/**
 * Tests for the options of one run before it starts, without the dialog that
 * edits them: the picked preset under them, what counts as a change of the
 * user's, and the template the note calls for.
 */

import { App } from 'obsidian';
import {
	type Profile,
	ProfileKindId,
	selectedProfileId,
	setSelectedProfileId,
} from 'src/settings/profiles';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { RunDraft } from 'src/transcription/RunDraft';
import { defaultSettings } from '../helpers/settingsFixtures';

/** A preset that sets the language, under a remark of the user's. */
const GERMAN: Profile = {
	id: 'preset-german',
	kind: ProfileKindId.RunPreset,
	name: 'German',
	body: '# Lessons\nlanguage: de',
};

/** A preset that names a profile nobody has. */
const STALE: Profile = {
	id: 'preset-stale',
	kind: ProfileKindId.RunPreset,
	name: 'Lectures',
	body: 'cleanup: Lectures',
};

/** A note template, which the note's rules do not choose. */
const BY_HAND: Profile = {
	id: 'template-by-hand',
	kind: ProfileKindId.LlmTemplate,
	name: 'Standup',
	body: '# {{summary}}',
};

/** A draft over settings that hold these profiles. */
function createSut(notePath = 'Notes/meeting.md'): {
	draft: RunDraft;
	settings: AudioRecorderSettings;
} {
	const settings = defaultSettings();
	settings.transcriptionLanguage = 'auto';
	settings.transcriptDestination = 'note';
	settings.llmPostProcessEnabled = false;
	settings.profiles = [...settings.profiles, GERMAN, STALE, BY_HAND];

	const draft = new RunDraft(
		new App(),
		() => settings,
		() => notePath,
	);
	return { draft, settings };
}

/** Turns the run into one that structures its note with a template. */
function writeTemplateNote(settings: AudioRecorderSettings): void {
	settings.llmPostProcessEnabled = true;
	settings.llmPostProcessTask = 'template';
}

describe('the options of a run', () => {
	it('start as the settings, which they never write', () => {
		const { draft, settings } = createSut();

		draft.settings.transcriptionLanguage = 'pl';

		expect(settings.transcriptionLanguage).toBe('auto');
		expect(draft.changes()).toEqual([['language', 'pl']]);
	});

	it('start over with each preset, dropping what was changed before', () => {
		const { draft } = createSut();
		draft.pick(GERMAN.id);
		draft.settings.transcriptionLanguage = 'pl';

		draft.pick('');

		expect(draft.settings.transcriptionLanguage).toBe('auto');
		expect(draft.changes()).toEqual([]);
	});

	it('stay the same object, which the rows on screen write into', () => {
		const { draft } = createSut();
		const before = draft.settings;

		draft.pick(GERMAN.id);

		expect(draft.settings).toBe(before);
		expect(before.transcriptionLanguage).toBe('de');
	});

	it('say why a preset could not be applied', () => {
		const { draft } = createSut();

		draft.pick(STALE.id);

		expect(draft.problem).toContain('No profile named "Lectures"');
	});

	it('write a file when no note is at hand, which is no change', () => {
		const { draft } = createSut('');

		expect(draft.settings.transcriptDestination).toBe('file');
		expect(draft.changes()).toEqual([]);
		expect(draft.presetBody()).toContain('destination: note');
	});
});

describe('the preset of a run', () => {
	it('has nothing to update while none is picked', () => {
		const { draft } = createSut();

		expect(draft.editedPreset()).toBeNull();
	});

	it('takes the changes over its own text', () => {
		const { draft } = createSut();
		draft.pick(GERMAN.id);
		draft.settings.transcriptionLanguage = 'pl';

		expect(draft.editedPreset()).toEqual({
			id: GERMAN.id,
			body: '# Lessons\nlanguage: pl',
		});
	});

	it('counts changes from the update on', () => {
		const { draft } = createSut();
		draft.pick(GERMAN.id);
		draft.settings.transcriptionLanguage = 'pl';

		draft.settleChanges();

		expect(draft.changes()).toEqual([]);
		expect(draft.presetBody()).toContain('language: pl');
	});

	it('is the saved one once the options were saved as one', () => {
		const { draft, settings } = createSut();
		draft.settings.transcriptionLanguage = 'pl';
		const saved = { ...GERMAN, id: 'preset-new', body: draft.presetBody() };
		settings.profiles = [...settings.profiles, saved];

		draft.adoptSavedPreset(saved.id, saved.body);

		expect(draft.editedPreset()?.id).toBe(saved.id);
		expect(draft.changes()).toEqual([]);
	});
});

describe('the note template of a run', () => {
	const templateOf = (settings: AudioRecorderSettings): string =>
		selectedProfileId(settings, ProfileKindId.LlmTemplate);

	it('is not routed for a run that writes no template note', () => {
		const { draft } = createSut();

		expect(draft.route).toBeUndefined();
	});

	it('is routed once the run comes to write one, as no change', () => {
		const { draft } = createSut();
		writeTemplateNote(draft.settings);

		draft.routeOnTemplateTask();

		expect(draft.route?.templateId).toBe(templateOf(draft.settings));
		expect(draft.changes().map(([param]) => param)).not.toContain(
			'template',
		);
	});

	it('is not routed over a template picked by hand', () => {
		const { draft } = createSut();
		writeTemplateNote(draft.settings);
		draft.routeOnTemplateTask();
		setSelectedProfileId(
			draft.settings,
			ProfileKindId.LlmTemplate,
			BY_HAND.id,
		);

		draft.routeOnTemplateTask();

		expect(templateOf(draft.settings)).toBe(BY_HAND.id);
	});
});
