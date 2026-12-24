/**
 * Contract tests for the editor of the obsidian mock.
 * @module tests/unit/mocks/obsidianEditor.test
 */

import { Editor, MarkdownView } from '../../mocks/obsidian';

/**
 * An editor holding a text.
 * @param text - What the note says
 * @returns The editor
 */
function createSut(text: string): Editor {
	const editor = new Editor();
	editor.setValue(text);
	return editor;
}

describe('Editor', () => {
	it('counts lines from zero', () => {
		const editor = createSut('one\ntwo\nthree');

		expect(editor.lineCount()).toBe(3);
		expect(editor.lastLine()).toBe(2);
		expect(editor.getLine(1)).toBe('two');
	});

	it.each([
		{ offset: 0, pos: { line: 0, ch: 0 } },
		{ offset: 3, pos: { line: 0, ch: 3 } },
		{ offset: 4, pos: { line: 1, ch: 0 } },
		{ offset: 7, pos: { line: 1, ch: 3 } },
	])('turns offset $offset into a position and back', ({ offset, pos }) => {
		const editor = createSut('one\ntwo');

		expect(editor.offsetToPos(offset)).toEqual(pos);
		expect(editor.posToOffset(pos)).toBe(offset);
	});

	it('puts the cursor where it is told by position or by line', () => {
		const editor = createSut('one\ntwo');

		editor.setCursor({ line: 1, ch: 2 });
		expect(editor.getCursor()).toEqual({ line: 1, ch: 2 });

		editor.setCursor(0, 1);
		expect(editor.getCursor()).toEqual({ line: 0, ch: 1 });
	});

	it('tells the ends of a selection made backwards apart', () => {
		const editor = createSut('one\ntwo');

		editor.setSelection({ line: 1, ch: 1 }, { line: 0, ch: 2 });

		expect(editor.somethingSelected()).toBe(true);
		expect(editor.getCursor('from')).toEqual({ line: 0, ch: 2 });
		expect(editor.getCursor('anchor')).toEqual({ line: 1, ch: 1 });
	});

	it('replaces the selection and leaves the cursor after the text', () => {
		const editor = createSut('one two');
		editor.setSelection({ line: 0, ch: 4 }, { line: 0, ch: 7 });

		editor.replaceSelection('three');

		expect(editor.getValue()).toBe('one three');
		expect(editor.somethingSelected()).toBe(false);
		expect(editor.getCursor()).toEqual({ line: 0, ch: 9 });
	});

	it('moves the cursor along with an edit made before it', () => {
		const editor = createSut('one\ntwo');
		editor.setCursor({ line: 1, ch: 1 });

		editor.replaceRange('zero\n', { line: 0, ch: 0 });

		expect(editor.getValue()).toBe('zero\none\ntwo');
		expect(editor.getCursor()).toEqual({ line: 2, ch: 1 });
	});
});

describe('MarkdownView', () => {
	it('is a view with an editor of its own', () => {
		const view = new MarkdownView();

		expect(view.getViewType()).toBe('markdown');
		expect(view.editor.getValue()).toBe('');
		expect(view.editor).not.toBe(new MarkdownView().editor);
	});
});
