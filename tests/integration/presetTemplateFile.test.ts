/**
 * Tests a transcription preset kept as a template file: the options its `aar`
 * property states and the note template its text is, read for the preset; the
 * run that picking it makes, from the dialog and from the command line; and
 * the template it carries, which comes before the note's own rules and is
 * never stored.
 * @module tests/integration/presetTemplateFile.test
 */

import {
	isPresetTemplateId,
	isTemplateFile,
	noteFields,
	presetFileText,
	presetTemplateId,
	presetTemplateProfile,
	withCarriedTemplates,
} from 'src/settings/presetFile';
import {
	presetTemplateOptions,
	runWithPreset,
	settingsWithPreset,
} from 'src/transcription/runPreset';
import { currentRunOptions } from 'src/transcription/runOptions';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	type Profile,
	ProfileKindId,
	selectedProfileId,
} from 'src/settings/profiles';
import { LlmTask } from 'src/transcription/llmPostProcess';
import {
	routeReasonText,
	routeTemplate,
	TEMPLATE_PROPERTY,
	TemplateRouteReason,
} from 'src/templates/templateRouting';
import { valueOrThrow } from 'src/utils/refusal';
import {
	LEFT_BY_FILE,
	presetForm,
	SET_BY_FILE,
	SET_BY_TEMPLATE,
	writePresetControl,
} from 'src/settings/presetControls';

/** A template file for a team's daily sync. */
const DAILY_SYNC_FILE = [
	'---',
	'aar:',
	'  engine: deepgram',
	'  language: [en, pl]',
	'  diarize: true',
	'  participants: PanFS Infra team',
	'tags: [meeting/daily]',
	'---',
	'# {{title}}',
	'',
	'{{transcript}}',
	'',
].join('\n');

/** The note template below the properties of {@link DAILY_SYNC_FILE}. */
const DAILY_SYNC_TEMPLATE = '# {{title}}\n\n{{transcript}}\n';

/** A note template stored in the settings, which no preset names. */
const STORED_TEMPLATE: Profile = {
	id: 'stored-template',
	kind: ProfileKindId.LlmTemplate,
	name: 'Meeting',
	body: '# Meeting\n\n{{transcript}}',
};

/** The roster the template file names. */
const TEAM: Profile = {
	id: 'team',
	kind: ProfileKindId.Participants,
	name: 'PanFS Infra team',
	body: 'Anna\nBoris',
};

/**
 * A preset kept as a template file, as the plugin holds it once the file is
 * read.
 * @param content - The file
 */
function templateFilePreset(content: string): Profile {
	const shell: Profile = {
		id: 'daily',
		kind: ProfileKindId.RunPreset,
		name: 'PanFS Infra Daily Sync',
		body: '',
		sourcePath: 'Templates/Daily sync.md',
		noteTemplate: '',
	};
	return { ...shell, ...noteFields(shell, content) };
}

/**
 * Settings that hold a preset, with post-processing off and the stored
 * template selected, so the preset is what turns both.
 * @param preset - The preset
 */
function settingsWith(preset: Profile) {
	return mergeSettings({
		transcriptionEnabled: true,
		transcriptionProvider: 'gemini',
		llmPostProcessEnabled: false,
		llmPostProcessTask: LlmTask.Cleanup,
		profiles: [STORED_TEMPLATE, TEAM, preset],
		selectedProfileIds: { [ProfileKindId.LlmTemplate]: STORED_TEMPLATE.id },
	});
}

describe('presetFileText', () => {
	it('reads the aar property as one option per line, as a preset of options writes them', () => {
		expect(presetFileText(DAILY_SYNC_FILE)).toEqual({
			options: [
				'engine: deepgram',
				'language: en, pl',
				'diarize: on',
				'participants: PanFS Infra team',
			].join('\n'),
			template: DAILY_SYNC_TEMPLATE,
		});
	});

	it('writes every kind of YAML value as the command line takes it', () => {
		const file = [
			'---',
			'aar:',
			'  diarize: false',
			'  ratio: 0.5',
			'  heading:',
			'  instruction: >',
			'    one line',
			'    folded',
			'  nested: {a: 1}',
			'---',
			'',
		].join('\n');

		expect(presetFileText(file).options.split('\n')).toEqual([
			'diarize: off',
			'ratio: 0.5',
			'heading:',
			'instruction: one line folded',
			'nested: {"a":1}',
		]);
	});

	it('reads a file without properties, or without aar, as one that sets no option', () => {
		expect(presetFileText('# {{title}}\n')).toEqual({
			options: '',
			template: '# {{title}}\n',
		});
		expect(presetFileText('---\ntags: [a]\n---\nText').options).toBe('');
		expect(presetFileText('---\naar:\n---\nText').options).toBe('');
	});

	it('states why properties that are not YAML were not read, as a line no run takes', () => {
		const options = presetFileText('---\naar: [unclosed\n---\n').options;

		expect(options).toMatch(/^aar: the properties are not valid YAML \(/);
	});

	it('states that aar takes one option per key when it holds a single value', () => {
		expect(presetFileText('---\naar: deepgram\n---\n').options).toBe(
			'aar: deepgram (write one option per key under it)',
		);
	});
});

describe('noteFields', () => {
	it('reads a template file into the options and the note template of its preset', () => {
		const preset = templateFilePreset(DAILY_SYNC_FILE);

		expect(preset.body).toContain('engine: deepgram');
		expect(preset.noteTemplate).toBe(DAILY_SYNC_TEMPLATE);
		expect(isTemplateFile(preset)).toBe(true);
	});

	it('reads any other note into the body alone, below its properties', () => {
		const note: Profile = {
			id: 'n',
			kind: ProfileKindId.RunPreset,
			name: 'Options note',
			body: '',
			sourcePath: 'Options.md',
		};

		expect(noteFields(note, DAILY_SYNC_FILE)).toEqual({
			body: DAILY_SYNC_TEMPLATE,
		});
		expect(isTemplateFile(note)).toBe(false);
	});

	it('makes no template of a file with nothing below its properties', () => {
		const preset = templateFilePreset('---\naar:\n  engine: gemini\n---\n');

		expect(presetTemplateProfile(preset)).toBeNull();
		expect(presetTemplateOptions(preset)).toEqual([]);
	});
});

describe('a run of a preset kept as a template file', () => {
	const preset = templateFilePreset(DAILY_SYNC_FILE);

	it('takes the options of the file, and structures with its text as the note template', () => {
		const { settings, problem } = settingsWithPreset(
			settingsWith(preset),
			preset.id,
		);

		expect(problem).toBeNull();
		expect(settings.transcriptionProvider).toBe('deepgram');
		expect(settings.transcriptionDiarize).toBe(true);
		expect(settings.llmPostProcessEnabled).toBe(true);
		expect(settings.llmPostProcessTask).toBe(LlmTask.Template);
		const templateId = selectedProfileId(
			settings,
			ProfileKindId.LlmTemplate,
		);
		expect(templateId).toBe(presetTemplateId(preset.id));
		expect(
			settings.profiles.find((profile) => profile.id === templateId),
		).toEqual({
			id: templateId,
			kind: ProfileKindId.LlmTemplate,
			name: preset.name,
			body: DAILY_SYNC_TEMPLATE,
			sourcePath: preset.sourcePath,
		});
	});

	it('leaves the plugin settings it was laid over as they were', () => {
		const live = settingsWith(preset);
		const stored = live.profiles.map((profile) => profile.id);

		settingsWithPreset(live, preset.id);

		expect(live.profiles.map((profile) => profile.id)).toEqual(stored);
		expect(selectedProfileId(live, ProfileKindId.LlmTemplate)).toBe(
			STORED_TEMPLATE.id,
		);
	});

	it('lets an option the file states decide over its note template', () => {
		const summarizing = templateFilePreset(
			DAILY_SYNC_FILE.replace('aar:\n', 'aar:\n  task: summary\n'),
		);

		const { settings } = settingsWithPreset(
			settingsWith(summarizing),
			summarizing.id,
		);

		expect(presetTemplateOptions(summarizing)).toEqual([
			'postprocess',
			'template',
		]);
		expect(settings.llmPostProcessTask).toBe(LlmTask.Summary);
	});

	it('lets an option typed on the command line decide over its note template', () => {
		const live = settingsWith(preset);
		const run = valueOrThrow(
			runWithPreset(live, { preset: preset.name, task: 'summary' }),
		);

		const settings = run.apply(live);

		expect(settings.transcriptionProvider).toBe('deepgram');
		expect(settings.llmPostProcessTask).toBe(LlmTask.Summary);
		expect(selectedProfileId(settings, ProfileKindId.LlmTemplate)).toBe(
			presetTemplateId(preset.id),
		);
	});

	it('carries its note template on the command line as in the dialog', () => {
		const live = settingsWith(preset);

		const settings = valueOrThrow(
			runWithPreset(live, { preset: preset.name }),
		).apply(live);

		expect(settings.llmPostProcessTask).toBe(LlmTask.Template);
		expect(selectedProfileId(settings, ProfileKindId.LlmTemplate)).toBe(
			presetTemplateId(preset.id),
		);
	});

	it('states no template among the options a run saves, since none is stored by that name', () => {
		const { settings } = settingsWithPreset(
			settingsWith(preset),
			preset.id,
		);

		const params = currentRunOptions(settings).map(([param]) => param);

		expect(params).not.toContain('template');
		expect(params).toContain('task');
	});

	it('keeps the carried template for a run that reads the stored profiles again', () => {
		const { settings } = settingsWithPreset(
			settingsWith(preset),
			preset.id,
		);

		const profiles = withCarriedTemplates(
			settingsWith(preset).profiles,
			settings.profiles,
		);

		expect(profiles.map((profile) => profile.id)).toEqual([
			...settingsWith(preset).profiles.map((profile) => profile.id),
			presetTemplateId(preset.id),
		]);
	});
});

describe('the template a template file carries, routed', () => {
	const preset = templateFilePreset(DAILY_SYNC_FILE);

	it('comes before the template the note names, its tags and its folder', () => {
		const { settings } = settingsWithPreset(
			settingsWith(preset),
			preset.id,
		);

		const route = routeTemplate(settings, {
			path: 'Meetings/Sync.md',
			frontmatter: { [TEMPLATE_PROPERTY]: STORED_TEMPLATE.name },
			tags: ['meeting'],
		});

		expect(route.templateId).toBe(presetTemplateId(preset.id));
		expect(route.reason).toBe(TemplateRouteReason.Preset);
		expect(routeReasonText(route)).toBe(
			"carried by the run preset's template file",
		);
	});

	it('leaves the note to decide when the preset carries no template', () => {
		const route = routeTemplate(settingsWith(preset), {
			path: 'Meetings/Sync.md',
			frontmatter: { [TEMPLATE_PROPERTY]: STORED_TEMPLATE.name },
			tags: [],
		});

		expect(route.reason).toBe(TemplateRouteReason.Property);
		expect(isPresetTemplateId(route.templateId)).toBe(false);
	});
});

describe('a template file stored in data.json', () => {
	it('keeps the note template last read for a preset, and drops it from any other kind', () => {
		const settings = mergeSettings({
			profiles: [
				{ ...templateFilePreset(DAILY_SYNC_FILE) },
				{ ...STORED_TEMPLATE, noteTemplate: 'stray' },
			],
		});

		const stored = (id: string) =>
			settings.profiles.find((profile) => profile.id === id);

		expect(stored('daily')?.noteTemplate).toBe(DAILY_SYNC_TEMPLATE);
		expect(stored(STORED_TEMPLATE.id)).not.toHaveProperty('noteTemplate');
	});
});

describe('the form of a preset kept as a template file', () => {
	const preset = templateFilePreset(DAILY_SYNC_FILE);

	/** Every row of the form, by its option. */
	const rows = (shown: Profile) =>
		new Map(
			presetForm(settingsWith(shown), shown, () => 'templateFile')
				.flatMap((group) => group.fields)
				.map((field) => [field.param, field]),
		);

	it('shows every row as the run has it, and lets none be edited', () => {
		const fields = rows(preset);

		expect(fields.size).toBeGreaterThan(0);
		expect([...fields.values()].every((field) => field.readOnly)).toBe(
			true,
		);
		expect(fields.get('engine')?.options).toHaveProperty('deepgram');
	});

	it('says of each row whether the file, its note template or the settings decide it', () => {
		const fields = rows(preset);

		expect(fields.get('engine')?.desc).toBe(SET_BY_FILE);
		expect(fields.get('participants')?.desc).toBe(SET_BY_FILE);
		expect(fields.get('task')?.desc).toBe(SET_BY_TEMPLATE);
		expect(fields.get('postprocess')?.desc).toBe(SET_BY_TEMPLATE);
		expect(fields.get('summary')?.desc).toBe(LEFT_BY_FILE);
	});

	it('hides the template row while the file is the template, and shows it when the file names one', () => {
		expect(rows(preset).get('template')?.shown).toBe(false);

		const naming = templateFilePreset(
			DAILY_SYNC_FILE.replace('aar:\n', 'aar:\n  template: Meeting\n'),
		);

		expect(rows(naming).get('template')).toMatchObject({
			shown: true,
			desc: SET_BY_FILE,
		});
	});

	it('writes nothing into a preset whose options are read from its file', () => {
		const held = { ...preset };

		expect(
			writePresetControl(settingsWith(held), held, 'engine', 'gemini'),
		).toBe(false);
		expect(held.body).toBe(preset.body);
	});
});
