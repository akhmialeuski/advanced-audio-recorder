/**
 * Type tests of the Obsidian mock against the published typings.
 *
 * Every suite trusts the mock, and nothing else notices when it answers with
 * something Obsidian never does. All its exports are compared here, a class
 * added tomorrow included, and `npm run typecheck` fails with the names of the
 * members that differ. The other direction - what the plugin uses and the mock
 * lacks - is the compile of src/ against the mock, `tests/tsconfig.mock.json`.
 *
 * One level is compared: the parameters and the result of a member, with an
 * object in them taken as just an object. An object a class holds, as `Vault`
 * holds its adapter, is compared by its own members as well. Whole classes cannot be compared,
 * because the mock leaves out on purpose what the plugin does not use. Of an
 * overloaded method the compiler offers the last signature only.
 * @module tests/unit/mocks/obsidianTypings.types.test
 */

import { expectTypeOf } from 'expect-type';
import type * as Obsidian from 'obsidian';
import type * as Mock from '../../mocks/obsidian';
import type { TestHookExports, TestHooks } from '../../mocks/testHooks';

type Real = typeof Obsidian;
type Double = typeof Mock;
type Shared = keyof Real & keyof Double;
type AnyFunction = (...args: never[]) => unknown;

/** A class's instance, read off the prototype: a constructor may be private. */
type Instance<T> = T extends { prototype: infer I } ? I : never;

/**
 * The exports the two share that are classes. A function has a prototype too,
 * so it is told apart by being callable.
 */
type SharedClass = {
	[K in Shared]: Double[K] extends AnyFunction
		? never
		: Double[K] extends { prototype: unknown }
			? K
			: never;
}[Shared];

/** A type with the inside of its objects and callbacks forgotten. */
type Shallow<T> = unknown extends T
	? unknown
	: T extends AnyFunction
		? AnyFunction
		: T extends Promise<infer V>
			? Promise<Shallow<V>>
			: T extends readonly (infer E)[]
				? Shallow<E>[]
				: T extends object
					? object
					: T;

/** A member as it is compared: a function by its signature. */
type Comparable<T> = unknown extends T
	? unknown
	: T extends (...args: infer A) => infer R
		? (...args: { [I in keyof A]: Shallow<A[I]> }) => Shallow<R>
		: Shallow<T>;

/** The names of what the two sides both have and type differently. */
type Mismatched<Ours, Theirs> = {
	[M in keyof Ours & keyof Theirs & string]: Comparable<
		Ours[M]
	> extends Comparable<Theirs[M]>
		? never
		: M;
}[keyof Ours & keyof Theirs & string];

type MismatchedMembers = {
	[
		K in SharedClass
	]: `${K}.${Mismatched<Instance<Double[K]>, Instance<Real[K]>>}`;
}[SharedClass];

/** The members of a class that are objects, and neither functions nor lists. */
type HeldObject<K extends SharedClass> = {
	[
		M in keyof Instance<Double[K]> & keyof Instance<Real[K]> & string
	]: NonNullable<Instance<Double[K]>[M]> extends
		AnyFunction | readonly unknown[] | Node
		? never
		: NonNullable<Instance<Double[K]>[M]> extends object
			? M
			: never;
}[keyof Instance<Double[K]> & keyof Instance<Real[K]> & string];

type MismatchedInside = {
	[K in SharedClass]: {
		[M in HeldObject<K>]: `${K}.${M}.${Mismatched<
			NonNullable<Instance<Double[K]>[M]>,
			NonNullable<Instance<Real[K]>[M & keyof Instance<Real[K]>]>
		>}`;
	}[HeldObject<K>];
}[SharedClass];

/** The one object of the mock that is written out by hand in a class. */
type OurAdapter = Instance<Double['Vault']>['adapter'];
type RealAdapter = Instance<Real['Vault']>['adapter'];

/**
 * The exports whose members are read off the export itself: `Platform`,
 * `MarkdownRenderer`, and the statics of a class.
 */
type SharedHolder = {
	[K in Shared]: Double[K] extends AnyFunction
		? never
		: Double[K] extends object
			? K
			: never;
}[Shared];

type MismatchedStatics = {
	[
		K in SharedHolder
	]: `${K}.${Mismatched<Omit<Double[K], 'prototype'>, Real[K]>}`;
}[SharedHolder];

/** What a holder has and Obsidian's has not, without the spy `Notice` is. */
type AddedStatics = {
	[K in SharedHolder]: `${K}.${Exclude<
		keyof Double[K],
		keyof Real[K] | keyof jest.MockInstance<unknown, []>
	> &
		string}`;
}[SharedHolder];

type MismatchedExports = Mismatched<
	Omit<Double, SharedClass>,
	Omit<Real, SharedClass>
>;

/** The members a class of the mock has and the real one does not. */
type Added<K extends SharedClass> = Exclude<
	keyof Instance<Double[K]>,
	keyof Instance<Real[K]>
> &
	string;

/** The hooks listed for a class and for the classes it extends. */
type Listed<K extends SharedClass> = {
	[B in keyof TestHooks]: Instance<Double[K]> extends Instance<Double[B]>
		? TestHooks[B]
		: never;
}[keyof TestHooks];

type UnlistedHooks = {
	[K in SharedClass]: `${K}.${Exclude<Added<K>, Listed<K>>}`;
}[SharedClass];

type StaleHooks = {
	[K in keyof TestHooks]: `${K}.${Exclude<TestHooks[K], Added<K>>}`;
}[keyof TestHooks];

/** The exports the mock adds to the module. */
type AddedExports = Exclude<keyof Double, keyof Real>;

// The expected type comes first, because the compiler's message quotes only the
// second, and that is what has to name the member.
describe('the Obsidian mock against the published typings', () => {
	it('types every member it shares with a class the same way', () => {
		expectTypeOf<never>().toEqualTypeOf<MismatchedMembers>();
	});

	it('types every member of an object a class holds the same way', () => {
		expectTypeOf<never>().toEqualTypeOf<MismatchedInside>();
	});

	it('adds no method to the adapter of the vault', () => {
		expectTypeOf<never>().toEqualTypeOf<
			Exclude<keyof OurAdapter, keyof RealAdapter>
		>();
	});

	it('types every function and value it shares the same way', () => {
		expectTypeOf<never>().toEqualTypeOf<MismatchedExports>();
	});

	it('types every member of a shared object and every static the same way', () => {
		expectTypeOf<never>().toEqualTypeOf<MismatchedStatics>();
	});

	it('adds no member to a shared object and no static to a class', () => {
		expectTypeOf<never>().toEqualTypeOf<AddedStatics>();
	});

	it('names each member it adds to a class as a test hook', () => {
		expectTypeOf<never>().toEqualTypeOf<UnlistedHooks>();
	});

	it('lists no hook that is gone or that Obsidian has', () => {
		expectTypeOf<never>().toEqualTypeOf<StaleHooks>();
	});

	it('names each export it adds as a test hook', () => {
		expectTypeOf<never>().toEqualTypeOf<
			Exclude<AddedExports, TestHookExports>
		>();
	});

	it('lists no export that is gone or that Obsidian has', () => {
		expectTypeOf<never>().toEqualTypeOf<
			Exclude<TestHookExports, AddedExports>
		>();
	});
});
