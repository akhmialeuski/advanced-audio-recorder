/**
 * The editor of a Markdown view, over a CodeMirror document as in Obsidian, so
 * positions, offsets and a selection an edit moves come out as they do there.
 * It has the members the plugin calls and no view: a test that needs the DOM
 * mounts one through tests/helpers/liveEditor.ts.
 * @module tests/mocks/textEditor
 */

import { EditorState } from '@codemirror/state';
import type { EditorPosition } from 'obsidian/obsidian';

/** Mock Editor: a text and one selection. */
export class Editor {
	private state = EditorState.create();

	getValue(): string {
		return this.state.doc.toString();
	}

	setValue(content: string): void {
		this.state = EditorState.create({ doc: content });
	}

	getLine(line: number): string {
		return this.state.doc.line(line + 1).text;
	}

	lineCount(): number {
		return this.state.doc.lines;
	}

	lastLine(): number {
		return this.state.doc.lines - 1;
	}

	offsetToPos(offset: number): EditorPosition {
		const line = this.state.doc.lineAt(offset);
		return { line: line.number - 1, ch: offset - line.from };
	}

	posToOffset(pos: EditorPosition): number {
		return this.state.doc.line(pos.line + 1).from + pos.ch;
	}

	getCursor(
		side: 'from' | 'to' | 'head' | 'anchor' = 'head',
	): EditorPosition {
		return this.offsetToPos(this.state.selection.main[side]);
	}

	setCursor(pos: EditorPosition | number, ch = 0): void {
		this.setSelection(typeof pos === 'number' ? { line: pos, ch } : pos);
	}

	setSelection(anchor: EditorPosition, head: EditorPosition = anchor): void {
		this.state = this.state.update({
			selection: {
				anchor: this.posToOffset(anchor),
				head: this.posToOffset(head),
			},
		}).state;
	}

	somethingSelected(): boolean {
		return !this.state.selection.main.empty;
	}

	getRange(from: EditorPosition, to: EditorPosition): string {
		return this.state.sliceDoc(
			this.posToOffset(from),
			this.posToOffset(to),
		);
	}

	replaceRange(
		replacement: string,
		from: EditorPosition,
		to: EditorPosition = from,
	): void {
		this.state = this.state.update({
			changes: {
				from: this.posToOffset(from),
				to: this.posToOffset(to),
				insert: replacement,
			},
		}).state;
	}

	replaceSelection(replacement: string): void {
		this.state = this.state.update(
			this.state.replaceSelection(replacement),
		).state;
	}
}
