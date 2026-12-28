/**
 * Unit tests for the suite's stand-in for Obsidian's settings framework: the
 * settings tab's tests read the rendered tab through it, so it has to render
 * and bind a definition tree the way the app does.
 * @module tests/unit/mocks/settingsFramework.test
 */

import type { Setting, SettingDefinitionItem } from 'obsidian';
import { stepperControl } from 'src/obsidian/stepperControl';
import { __setApiVersion } from '../../mocks/obsidian';
import { at } from '../../helpers/assertions';
import { allEls, clickControl, control, el, maybeEl } from '../../helpers/dom';
import { SETTING } from '../../helpers/selectors';
import {
	rowInput,
	rowSecretId,
	rowSelect,
	rowTextarea,
	rowToggle,
	settingNames,
	settingRow,
} from '../../helpers/settingRows';
import {
	FRAMEWORK_ACTION_ROW_CLASS,
	FRAMEWORK_INVALID_INPUT_CLASS,
	FRAMEWORK_SECRET_UNLINK_LABEL,
	FRAMEWORK_SETTING_ERROR_CLASS,
	FRAMEWORK_STACKED_CLASS,
	SettingsFramework,
	type SettingsFrameworkHost,
} from '../../mocks/settingsFramework';
import { partial } from '../../helpers/doubles';

describe('SettingsFramework', () => {
	let values: Record<string, unknown>;
	let setControlValue: jest.Mock;
	let host: SettingsFrameworkHost;
	let renderer: SettingsFramework;
	let containerEl: HTMLElement;

	beforeEach(() => {
		values = { debug: false, filePrefix: 'recording', splitMinutes: 10 };
		setControlValue = jest.fn((key: string, value: unknown) => {
			values[key] = value;
		});
		host = {
			getControlValue: (key: string): unknown => values[key],
			setControlValue,
		};
		renderer = new SettingsFramework(host);
		containerEl = createDiv();
	});

	/** Names of the rows rendered into the container, in order. */
	const renderedNames = (): string[] => settingNames(containerEl);

	/** The row carrying a given setting name. */
	const rowFor = (name: string): HTMLElement => settingRow(containerEl, name);

	describe('structure', () => {
		it('renders a group as its heading followed by its rows', () => {
			renderer.render(containerEl, [
				{
					type: 'group',
					heading: 'Diagnostics',
					items: [
						{
							name: 'Debug mode',
							control: { type: 'toggle', key: 'debug' },
						},
					],
				},
			]);

			expect(renderedNames()).toEqual(['Diagnostics', 'Debug mode']);
		});

		it('renders a sub-page as its heading followed by its rows', () => {
			renderer.render(containerEl, [
				{
					type: 'page',
					name: 'Transcription',
					items: [
						{
							name: 'Enable transcription',
							control: {
								type: 'toggle',
								key: 'transcriptionEnabled',
							},
						},
					],
				},
			]);

			expect(renderedNames()).toEqual([
				'Transcription',
				'Enable transcription',
			]);
		});

		it('clears the container before rendering again', () => {
			const definitions: SettingDefinitionItem[] = [
				{
					name: 'Debug mode',
					control: { type: 'toggle', key: 'debug' },
				},
			];

			renderer.render(containerEl, definitions);
			renderer.render(containerEl, definitions);

			expect(renderedNames()).toEqual(['Debug mode']);
		});
	});

	describe('drawing again while a field is in use', () => {
		const PREFIX_ROW: SettingDefinitionItem = {
			name: 'File prefix',
			control: { type: 'text', key: 'filePrefix' },
		};

		const DEBUG_ROW: SettingDefinitionItem = {
			name: 'Debug mode',
			control: { type: 'toggle', key: 'debug' },
		};

		const SPLIT_ROW: SettingDefinitionItem = {
			name: 'Part length',
			control: { type: 'number', key: 'splitMinutes' },
		};

		beforeEach(() => {
			document.body.appendChild(containerEl);
		});

		afterEach(() => {
			containerEl.remove();
		});

		/** Draws the rows with the focus in the first field, then the others. */
		const redrawn = (
			first: SettingDefinitionItem,
			later: SettingDefinitionItem[],
		): HTMLInputElement => {
			renderer.render(containerEl, [DEBUG_ROW, first, SPLIT_ROW]);
			const field = el<HTMLInputElement>(
				containerEl,
				'input:not([type="checkbox"])',
			);

			field.focus();

			renderer.render(containerEl, later);
			return field;
		};

		it('keeps the row of a declared control that has the focus', () => {
			const field = redrawn(PREFIX_ROW, [
				SPLIT_ROW,
				PREFIX_ROW,
				DEBUG_ROW,
			]);

			expect(document.activeElement).toBe(field);
			expect(rowInput(rowFor('File prefix'))).toBe(field);
			expect(renderedNames()).toEqual([
				'Part length',
				'File prefix',
				'Debug mode',
			]);
		});

		it.each([
			{
				name: 'its control is no longer declared',
				first: PREFIX_ROW,
				later: [DEBUG_ROW],
			},
			{
				name: 'a render callback drew it',
				first: {
					name: 'By hand',
					render: (setting: Setting): void => {
						setting.addText(() => undefined);
					},
				},
				later: [DEBUG_ROW],
			},
		])('takes the row away when $name', ({ first, later }) => {
			const field = redrawn(first, later);

			expect(field.isConnected).toBe(false);
			expect(renderedNames()).toEqual(['Debug mode']);
		});
	});

	describe('controls', () => {
		it('shows the stored value and writes a toggle back through the host', () => {
			values['debug'] = true;
			renderer.render(containerEl, [
				{
					name: 'Debug mode',
					control: { type: 'toggle', key: 'debug' },
				},
			]);

			rowToggle(rowFor('Debug mode')).click();

			expect(setControlValue).toHaveBeenCalledWith('debug', false);
		});

		it('stacks a text area under its name', () => {
			values['terms'] = 'kubectl, Kubernetes';
			renderer.render(containerEl, [
				{
					name: 'Terms',
					control: { type: 'textarea', key: 'terms', rows: 8 },
				},
			]);

			const row = rowFor('Terms');
			const textarea = rowTextarea(row);
			expect(textarea.value).toBe('kubectl, Kubernetes');
			expect(textarea.rows).toBe(8);
			// The framework lays a text area out full width under its name.
			expect(row.classList.contains(FRAMEWORK_STACKED_CLASS)).toBe(true);
		});

		it('writes a dropdown selection back through the host', () => {
			values['mode'] = 'single';
			renderer.render(containerEl, [
				{
					name: 'Output mode',
					control: {
						type: 'dropdown',
						key: 'mode',
						options: {
							single: 'Single file',
							multiple: 'Multiple',
						},
					},
				},
			]);

			const select = rowSelect(rowFor('Output mode'));
			expect(select.value).toBe('single');
			select.value = 'multiple';
			select.dispatchEvent(new Event('change'));

			expect(setControlValue).toHaveBeenCalledWith('mode', 'multiple');
		});

		it('falls back to the declared default when nothing is stored', () => {
			// A control the settings hold no value for yet - a fresh install,
			// or a key the store answers with nothing - opens on what the
			// definition declares rather than on the first option by accident.
			renderer.render(containerEl, [
				{
					name: 'Output mode',
					control: {
						type: 'dropdown',
						key: 'mode',
						defaultValue: 'multiple',
						options: {
							single: 'Single file',
							multiple: 'Multiple',
						},
					},
				},
			]);

			expect(rowSelect(rowFor('Output mode')).value).toBe('multiple');
		});

		it('opens on no option at all when nothing is stored and none is declared', () => {
			// With neither a stored value nor a declared default there is no
			// answer to show, and showing the first option would claim one the
			// settings never made.
			renderer.render(containerEl, [
				{
					name: 'Output mode',
					control: {
						type: 'dropdown',
						key: 'mode',
						options: {
							'': 'None',
							single: 'Single file',
						},
					},
				},
			]);

			expect(rowSelect(rowFor('Output mode')).value).toBe('');
		});

		it('writes a text value back through the host', () => {
			renderer.render(containerEl, [
				{
					name: 'File prefix',
					control: { type: 'text', key: 'filePrefix' },
				},
			]);

			const input = rowInput(rowFor('File prefix'));
			expect(input.value).toBe('recording');
			input.value = 'meeting';
			input.dispatchEvent(new Event('input'));

			expect(setControlValue).toHaveBeenCalledWith(
				'filePrefix',
				'meeting',
			);
		});

		it('rejects a text value its validator refuses, and marks the field', () => {
			renderer.render(containerEl, [
				{
					name: 'Part name suffix',
					control: {
						type: 'text',
						key: 'suffix',
						validate: (value: string) =>
							/^[\w-]*$/.test(value)
								? undefined
								: 'Letters, digits, hyphens and underscores only.',
					},
				},
			]);

			const input = rowInput(rowFor('Part name suffix'));
			input.value = 'bad suffix';
			input.dispatchEvent(new Event('input'));

			expect(setControlValue).not.toHaveBeenCalled();
			expect(
				input.classList.contains(FRAMEWORK_INVALID_INPUT_CLASS),
			).toBe(true);
		});

		it('rejects a number outside the control bounds', () => {
			renderer.render(containerEl, [
				{
					name: 'Part duration',
					control: {
						type: 'number',
						key: 'splitMinutes',
						min: 1,
						max: 60,
					},
				},
			]);

			const input = rowInput(rowFor('Part duration'));
			expect(input.value).toBe('10');
			input.value = '120';
			input.dispatchEvent(new Event('blur'));
			expect(setControlValue).not.toHaveBeenCalled();

			input.value = '20';
			input.dispatchEvent(new Event('blur'));
			expect(setControlValue).toHaveBeenCalledWith('splitMinutes', 20);
		});

		it('accepts and refuses exactly what the declared grid does', () => {
			// The tree is one description of the settings, so the Obsidian
			// without a declarative API has to accept the same values the one
			// with it accepts: the bounds and the grid between them.
			values['cutoffHz'] = 100;
			renderer.render(containerEl, [
				{
					name: 'High-pass cutoff',
					control: {
						type: 'number',
						key: 'cutoffHz',
						min: 20,
						max: 300,
						step: 5,
					},
				},
			]);

			const input = rowInput(rowFor('High-pass cutoff'));
			input.value = '137';
			input.dispatchEvent(new Event('blur'));
			expect(setControlValue).not.toHaveBeenCalled();
			expect(
				input.classList.contains(FRAMEWORK_INVALID_INPUT_CLASS),
			).toBe(true);

			input.value = '135';
			input.dispatchEvent(new Event('blur'));

			expect(setControlValue).toHaveBeenCalledWith('cutoffHz', 135);
			expect(
				input.classList.contains(FRAMEWORK_INVALID_INPUT_CLASS),
			).toBe(false);
		});
	});

	describe('a stepper, as Obsidian 1.16.2 draws one', () => {
		/** The row of a share stepped by quarters, and its two buttons. */
		function createStepper(
			stored: number,
			disabled = false,
		): { valueEl: HTMLElement; less: HTMLElement; more: HTMLElement } {
			__setApiVersion('1.16.2');
			values['share'] = stored;
			renderer.render(containerEl, [
				{
					name: 'Share',
					control: stepperControl({
						key: 'share',
						min: 0,
						max: 1,
						step: 0.25,
						disabled: () => disabled,
					}),
				},
			]);
			const row = rowFor('Share');

			return {
				valueEl: el(row, SETTING.stepperValue),
				less: el(row, SETTING.stepperLess),
				more: el(row, SETTING.stepperMore),
			};
		}

		it('writes a step at a time and stops at the end of the range', () => {
			const { valueEl, less, more } = createStepper(0.75);

			more.click();
			more.click();
			less.click();

			expect(setControlValue.mock.calls).toEqual([
				['share', 1],
				['share', 0.75],
			]);
			expect(valueEl.textContent).toBe('0.75');
		});

		it('shows a value between two steps as the nearest one, and leaves it', () => {
			const { valueEl } = createStepper(0.6);

			expect(valueEl.textContent).toBe('0.50');
			expect(setControlValue).not.toHaveBeenCalled();
		});

		it('takes no press while its row is disabled', () => {
			const { more } = createStepper(0.5, true);

			more.click();

			expect(setControlValue).not.toHaveBeenCalled();
		});
	});

	describe('secret controls, standing in for the keychain picker', () => {
		/** A row linking the OpenAI key's secret. */
		const secretRow = (disabled = false): SettingDefinitionItem[] => [
			{
				name: 'OpenAI API key',
				control: {
					type: 'secret',
					key: 'whisperApiKeySecret',
					disabled,
				},
			},
		];

		it('shows the ID of the linked secret, never a key', () => {
			values['whisperApiKeySecret'] = 'openai-api-key';

			renderer.render(containerEl, secretRow());

			expect(rowSecretId(rowFor('OpenAI API key'))).toBe(
				'openai-api-key',
			);
		});

		it('shows nothing while no secret is linked', () => {
			renderer.render(containerEl, secretRow());

			expect(rowSecretId(rowFor('OpenAI API key'))).toBe('');
		});

		it('writes null through the host when the secret is unlinked, as the app does', () => {
			values['whisperApiKeySecret'] = 'openai-api-key';
			renderer.render(containerEl, secretRow());
			const row = rowFor('OpenAI API key');

			clickControl(row, FRAMEWORK_SECRET_UNLINK_LABEL);

			expect(setControlValue).toHaveBeenCalledWith(
				'whisperApiKeySecret',
				null,
			);
			expect(rowSecretId(row)).toBe('');
		});

		it('writes nothing from a disabled control', () => {
			values['whisperApiKeySecret'] = 'openai-api-key';
			renderer.render(containerEl, secretRow(true));
			const row = rowFor('OpenAI API key');

			clickControl(row, FRAMEWORK_SECRET_UNLINK_LABEL);

			expect(setControlValue).not.toHaveBeenCalled();
			expect(
				control(row, FRAMEWORK_SECRET_UNLINK_LABEL),
			).toBeDisabledControl();
		});
	});

	describe('the declared validator, which every control carries', () => {
		/** The refusal stated under a row, or '' when the row states none. */
		const rejectionOn = (name: string): string =>
			maybeEl(rowFor(name), `.${FRAMEWORK_SETTING_ERROR_CLASS}`)
				?.textContent ?? '';

		/** A tree with one engine dropdown that refuses one of its options. */
		const engineTree = (): SettingDefinitionItem[] => [
			{
				name: 'Transcription engine',
				control: {
					type: 'dropdown',
					key: 'engine',
					options: {
						['whisper-api']: 'Whisper API',
						['local-whisper']: 'Local whisper.cpp',
					},
					validate: (value: string) =>
						value === 'local-whisper'
							? 'Not available on this device.'
							: undefined,
				},
			},
		];

		it('refuses a dropdown option its validator rules out', () => {
			// The framework refuses the change and states why, so an engine this
			// device cannot run never becomes the stored engine.
			values['engine'] = 'whisper-api';
			renderer.render(containerEl, engineTree());

			const select = rowSelect(rowFor('Transcription engine'));
			select.value = 'local-whisper';
			select.dispatchEvent(new Event('change'));

			expect(setControlValue).not.toHaveBeenCalled();
			expect(rejectionOn('Transcription engine')).toBe(
				'Not available on this device.',
			);
			// Put back to what is stored: a refused choice left on screen reads
			// as a choice that was taken.
			expect(select.value).toBe('whisper-api');
		});

		it('takes a dropdown option its validator accepts, and clears the refusal', () => {
			values['engine'] = 'whisper-api';
			renderer.render(containerEl, engineTree());

			const select = rowSelect(rowFor('Transcription engine'));
			select.value = 'local-whisper';
			select.dispatchEvent(new Event('change'));
			select.value = 'whisper-api';
			select.dispatchEvent(new Event('change'));

			expect(setControlValue).toHaveBeenCalledWith(
				'engine',
				'whisper-api',
			);
			expect(rejectionOn('Transcription engine')).toBe('');
		});

		it('states a refusal the stored value already stands in, without rewriting it', () => {
			// A config synced from a desktop, read on a phone. The framework
			// validates the seeded value on mount and shows the message without
			// replacing what is stored, because the value is the user's and it
			// works again the moment the vault is opened where it came from.
			values['engine'] = 'local-whisper';
			renderer.render(containerEl, engineTree());

			expect(rejectionOn('Transcription engine')).toBe(
				'Not available on this device.',
			);
			expect(setControlValue).not.toHaveBeenCalled();
			expect(values['engine']).toBe('local-whisper');
		});

		it('grows no error line on a row whose value is accepted', () => {
			values['engine'] = 'whisper-api';
			renderer.render(containerEl, engineTree());

			expect(
				maybeEl(
					rowFor('Transcription engine'),
					`.${FRAMEWORK_SETTING_ERROR_CLASS}`,
				),
			).toBeNull();
		});

		it('refuses a toggle its validator rules out and puts the switch back', () => {
			values['experimental'] = false;
			renderer.render(containerEl, [
				{
					name: 'Experimental mode',
					control: {
						type: 'toggle',
						key: 'experimental',
						validate: (value: boolean) =>
							value ? 'Not supported here.' : undefined,
					},
				},
			]);

			const row = rowFor('Experimental mode');
			rowToggle(row).click();

			expect(setControlValue).not.toHaveBeenCalled();
			expect(rejectionOn('Experimental mode')).toBe(
				'Not supported here.',
			);
			// Restoring a component notifies its own change handler on Obsidian,
			// so the put-back must not be taken for a fresh edit and stored.
			expect(setControlValue).toHaveBeenCalledTimes(0);
		});

		it('refuses a folder path its validator rules out and marks the field', () => {
			renderer.render(containerEl, [
				{
					name: 'Recording folder',
					control: {
						type: 'folder',
						key: 'folder',
						validate: (value: string) =>
							value.startsWith('/')
								? 'Use a vault-relative path.'
								: undefined,
					},
				},
			]);

			const input = rowInput(rowFor('Recording folder'));
			input.value = '/absolute';
			input.dispatchEvent(new Event('input'));

			expect(setControlValue).not.toHaveBeenCalled();
			expect(
				input.classList.contains(FRAMEWORK_INVALID_INPUT_CLASS),
			).toBe(true);
			expect(rejectionOn('Recording folder')).toBe(
				'Use a vault-relative path.',
			);
		});

		it('refuses a file path its validator rules out and stores one it accepts', () => {
			renderer.render(containerEl, [
				{
					name: 'Source note',
					control: {
						type: 'file',
						key: 'note',
						validate: (value: string) =>
							value === '' || value.endsWith('.md')
								? undefined
								: 'No note at this path.',
					},
				},
			]);
			const input = rowInput(rowFor('Source note'));

			input.value = 'Glossaries/Stand';
			input.dispatchEvent(new Event('input'));
			expect(setControlValue).not.toHaveBeenCalled();
			expect(rejectionOn('Source note')).toBe('No note at this path.');

			input.value = 'Glossaries/Standup.md';
			input.dispatchEvent(new Event('input'));
			expect(setControlValue).toHaveBeenCalledWith(
				'note',
				'Glossaries/Standup.md',
			);
		});

		it('applies a number control validator on top of its bounds and grid', () => {
			// Both belong to the same declaration, so the value has to clear the
			// grid and then whatever the validator adds beyond it.
			values['chunkMb'] = 24;
			renderer.render(containerEl, [
				{
					name: 'Upload chunk size',
					control: {
						type: 'number',
						key: 'chunkMb',
						min: 1,
						max: 100,
						step: 1,
						validate: (value: number) =>
							value > 25
								? 'This engine accepts 25 MB per request.'
								: undefined,
					},
				},
			]);

			const input = rowInput(rowFor('Upload chunk size'));
			input.value = '40';
			input.dispatchEvent(new Event('blur'));

			expect(setControlValue).not.toHaveBeenCalled();
			expect(rejectionOn('Upload chunk size')).toBe(
				'This engine accepts 25 MB per request.',
			);
			expect(
				input.classList.contains(FRAMEWORK_INVALID_INPUT_CLASS),
			).toBe(true);
		});

		it('leaves a free-text field to be finished rather than putting it back', () => {
			// Text arrives a character at a time, so a value that is not valid yet
			// is marked; replacing it would fight the person typing.
			renderer.render(containerEl, [
				{
					name: 'Language',
					control: {
						type: 'text',
						key: 'language',
						validate: (value: string) =>
							/^[a-z]{2}$/.test(value)
								? undefined
								: 'Use an ISO code such as en.',
					},
				},
			]);

			const input = rowInput(rowFor('Language'));
			input.value = 'e';
			input.dispatchEvent(new Event('input'));

			expect(input.value).toBe('e');
			expect(rejectionOn('Language')).toBe('Use an ISO code such as en.');

			input.value = 'en';
			input.dispatchEvent(new Event('input'));

			expect(setControlValue).toHaveBeenCalledWith('language', 'en');
			expect(rejectionOn('Language')).toBe('');
		});
	});

	describe('predicates', () => {
		const revealTree = (): SettingDefinitionItem[] => [
			{
				name: 'Enhanced audio player',
				control: { type: 'toggle', key: 'player' },
			},
			{
				name: 'Show waveform',
				visible: () => values['player'] === true,
				control: { type: 'toggle', key: 'waveform' },
			},
		];

		it('leaves a row hidden while its visible predicate is false', () => {
			values['player'] = false;
			renderer.render(containerEl, revealTree());

			expect(rowFor('Show waveform').style.display).toBe('none');
		});

		it('reveals the row when the setting it depends on changes', () => {
			// The framework re-evaluates predicates after every change it
			// persists; without doing the same here, the revealed row would only
			// appear after the tab was reopened.
			values['player'] = false;
			renderer.render(containerEl, revealTree());

			rowToggle(rowFor('Enhanced audio player')).click();

			expect(rowFor('Show waveform').style.display).toBe('');
		});

		/**
		 * A switch and a whole block gated on it, which is the shape of the
		 * transcription section: the master switch is outside the blocks it
		 * reveals.
		 */
		const blockTree = (): SettingDefinitionItem[] => [
			{
				name: 'Enable transcription',
				control: { type: 'toggle', key: 'transcription' },
			},
			{
				type: 'group',
				heading: 'Transcript output',
				visible: () => values['transcription'] === true,
				items: [
					{
						name: 'Destination',
						control: { type: 'toggle', key: 'destination' },
					},
				],
			},
		];

		it('leaves a whole block hidden while its predicate is false', () => {
			values['transcription'] = false;
			renderer.render(containerEl, blockTree());

			expect(rowFor('Transcript output').style.display).toBe('none');
			expect(rowFor('Destination').style.display).toBe('none');
		});

		it('reveals a block when the switch that gates it turns on', () => {
			// A block skipped at render time could never come back: the switch
			// that reveals it had nothing to reveal, so turning transcription on
			// left the rest of the section missing until the tab was reopened.
			values['transcription'] = false;
			renderer.render(containerEl, blockTree());

			rowToggle(rowFor('Enable transcription')).click();

			expect(rowFor('Transcript output').style.display).toBe('');
			expect(rowFor('Destination').style.display).toBe('');
		});

		it('keeps a nested block hidden while its own block is', () => {
			// The predicate of an inner block can hold while the block around it
			// does not; what the user sees is the outer answer.
			values['transcription'] = false;
			renderer.render(containerEl, [
				{
					type: 'group',
					heading: 'Transcription',
					visible: () => values['transcription'] === true,
					items: [
						{
							type: 'page',
							name: 'Engines',
							visible: () => true,
							items: [
								{
									name: 'Base URL',
									control: {
										type: 'text',
										key: 'baseUrl',
									},
								},
							],
						},
					],
				},
			]);

			expect(rowFor('Engines').style.display).toBe('none');
			expect(rowFor('Base URL').style.display).toBe('none');
		});

		it('disables a control whose disabled predicate holds', () => {
			renderer.render(containerEl, [
				{
					name: 'Speaker diarization',
					control: {
						type: 'toggle',
						key: 'diarize',
						disabled: () => true,
					},
				},
			]);

			rowToggle(rowFor('Speaker diarization')).click();

			expect(setControlValue).not.toHaveBeenCalled();
		});
	});

	describe('lists', () => {
		const listTree = (
			items: string[],
			handlers: {
				onDelete?: jest.Mock;
				addItem?: jest.Mock;
			} = {},
		): SettingDefinitionItem[] => [
			{
				type: 'list',
				heading: 'Whisper models',
				emptyState: 'No models saved yet.',
				...(handlers.onDelete ? { onDelete: handlers.onDelete } : {}),
				...(handlers.addItem
					? {
							addItem: {
								name: 'Add model',
								action: handlers.addItem,
							},
						}
					: {}),
				search: {
					placeholder: 'Filter models',
					match: (def, query) =>
						(def as { name: string }).name
							.toLowerCase()
							.includes(query.toLowerCase()),
				},
				items: items.map((name) => ({ name, searchable: true })),
			},
		];

		it('shows the empty state in place of an empty list', () => {
			renderer.render(containerEl, listTree([]));

			expect(renderedNames()).toEqual([
				'Whisper models',
				'No models saved yet.',
			]);
		});

		it('offers an add affordance that runs the list action', () => {
			const addItem = jest.fn();
			renderer.render(containerEl, listTree(['whisper-1'], { addItem }));

			el(containerEl, SETTING.addItemButton).click();

			expect(addItem).toHaveBeenCalledTimes(1);
		});

		/**
		 * The delete affordance of a rendered list row. Obsidian's extra
		 * button is a clickable-icon div, so it is found the way it exists
		 * rather than as a native button.
		 * @param name - Name of the row whose delete button is wanted
		 */
		const deleteButtonFor = (name: string): HTMLElement => {
			return el(rowFor(name), '.setting-item-control .clickable-icon');
		};

		it('deletes an entry by its position in the list', () => {
			const onDelete = jest.fn();
			renderer.render(
				containerEl,
				listTree(['whisper-1', 'whisper-2'], { onDelete }),
			);

			deleteButtonFor('whisper-2').click();

			expect(onDelete).toHaveBeenCalledWith(1);
		});

		it('deletes an entry without also running the row action', () => {
			// A model catalogue is both: the row picks the id and the button
			// deletes it. The row listens on the whole row and the button sits
			// inside it, so a delete used to bubble back out as "the row was
			// clicked" - which removed an id and immediately selected it again.
			// The click has to end at the button, since what element Obsidian
			// builds that button from is not this renderer's to know.
			const onDelete = jest.fn();
			const action = jest.fn();
			renderer.render(containerEl, [
				partial<SettingDefinitionItem>({
					type: 'list',
					onDelete,
					items: [{ name: 'whisper-1', action }],
				}),
			]);

			deleteButtonFor('whisper-1').click();

			expect(onDelete).toHaveBeenCalledWith(0);
			expect(action).not.toHaveBeenCalled();
		});

		it('still runs the row action when the row itself is clicked', () => {
			const onDelete = jest.fn();
			const action = jest.fn();
			renderer.render(containerEl, [
				partial<SettingDefinitionItem>({
					type: 'list',
					onDelete,
					items: [{ name: 'whisper-1', action }],
				}),
			]);

			rowFor('whisper-1').click();

			expect(action).toHaveBeenCalledTimes(1);
			expect(onDelete).not.toHaveBeenCalled();
		});

		it('filters the list through the group search field', () => {
			// The framework renders a search input in the group header and hides
			// the rows its predicate rejects; the same filter reaches this
			// Obsidian, which has no group header to put it in.
			renderer.render(containerEl, listTree(['whisper-1', 'nova-2']));

			const search = el<HTMLInputElement>(
				containerEl,
				SETTING.searchInput,
			);
			search.value = 'nova';
			search.dispatchEvent(new Event('input'));

			expect(rowFor('whisper-1').style.display).toBe('none');
			expect(rowFor('nova-2').style.display).toBe('');
		});

		it('filters a list whose entries are pages by the entry name', () => {
			// A profile catalogue is a list of entities, so each entry is a page
			// rather than a row and the rows on screen are that page's. Matching
			// the rows instead left the filter matching nothing at all.
			renderer.render(containerEl, [
				{
					type: 'list',
					heading: 'Dictionary profiles',
					search: {
						placeholder: 'Filter profiles',
						match: (def, query) =>
							(def as { name: string }).name
								.toLowerCase()
								.includes(query.toLowerCase()),
					},
					items: ['Legal', 'Standup'].map((name) => ({
						type: 'page' as const,
						name,
						items: [
							{
								name: `${name} terms`,
								control: {
									type: 'textarea' as const,
									key: `terms.${name}`,
								},
							},
						],
					})),
				},
			]);

			const search = el<HTMLInputElement>(
				containerEl,
				SETTING.searchInput,
			);
			search.value = 'legal';
			search.dispatchEvent(new Event('input'));

			expect(rowFor('Legal terms').style.display).toBe('');
			expect(rowFor('Standup terms').style.display).toBe('none');
		});

		it('narrows each list through its own search field', () => {
			// This Obsidian has no sub-pages, so every list is on screen at
			// once and so is every filter. A single remembered query was
			// replaced by whichever field was typed into last, which left the
			// other list showing everything under a field that still read as
			// filtering it.
			const searchable = (
				heading: string,
				names: string[],
			): SettingDefinitionItem => ({
				type: 'list',
				heading,
				search: {
					placeholder: `Filter ${heading}`,
					match: (def, query): boolean =>
						def.name.toLowerCase().includes(query.toLowerCase()),
				},
				items: names.map((name) => ({ name })),
			});
			renderer.render(containerEl, [
				searchable('Whisper models', ['whisper-1', 'nova-2']),
				searchable('Gemini models', [
					'gemini-3.5-flash',
					'gemini-2.5-pro',
				]),
			]);

			const searches = allEls<HTMLInputElement>(
				containerEl,
				SETTING.searchInput,
			);
			const whisperSearch = at(searches, 0, 'search field');
			const geminiSearch = at(searches, 1, 'search field');
			whisperSearch.value = 'nova';
			whisperSearch.dispatchEvent(new Event('input'));
			geminiSearch.value = 'pro';
			geminiSearch.dispatchEvent(new Event('input'));

			// Each query narrows its own list and leaves the other alone.
			expect(rowFor('whisper-1').style.display).toBe('none');
			expect(rowFor('nova-2').style.display).toBe('');
			expect(rowFor('gemini-3.5-flash').style.display).toBe('none');
			expect(rowFor('gemini-2.5-pro').style.display).toBe('');
		});

		it('forgets every query when the tree is rendered again', () => {
			renderer.render(containerEl, listTree(['whisper-1', 'nova-2']));
			const search = el<HTMLInputElement>(
				containerEl,
				SETTING.searchInput,
			);
			search.value = 'nova';
			search.dispatchEvent(new Event('input'));

			renderer.render(containerEl, listTree(['whisper-1', 'nova-2']));

			// The field is gone with the rows it filtered, so the query it held
			// must not keep hiding rows nothing is narrowing any more.
			expect(rowFor('whisper-1').style.display).toBe('');
			expect(rowFor('nova-2').style.display).toBe('');
		});
	});

	describe('action rows', () => {
		it('runs the action when the row is clicked', () => {
			const action = jest.fn();
			renderer.render(containerEl, [{ name: 'System info', action }]);

			const row = rowFor('System info');
			expect(row.classList.contains(FRAMEWORK_ACTION_ROW_CLASS)).toBe(
				true,
			);
			row.click();

			expect(action).toHaveBeenCalledTimes(1);
			expect(action).toHaveBeenCalledWith(row, 0);
		});
	});

	describe('render rows', () => {
		it('hands the definition the row it would get from the framework', () => {
			const render = jest.fn((setting: { settingEl: HTMLElement }) => {
				setting.settingEl.createDiv({ cls: 'aar-custom' });
			});

			renderer.render(containerEl, [{ name: 'Test recording', render }]);

			expect(render).toHaveBeenCalledTimes(1);
			expect(
				maybeEl(rowFor('Test recording'), SETTING.custom),
			).not.toBeNull();
		});

		it('runs the cleanup it returned before rendering again', () => {
			const cleanup = jest.fn();
			const definitions: SettingDefinitionItem[] = [
				{
					name: 'Test recording',
					render: () => cleanup,
				},
			];

			renderer.render(containerEl, definitions);
			expect(cleanup).not.toHaveBeenCalled();

			renderer.render(containerEl, definitions);

			expect(cleanup).toHaveBeenCalledTimes(1);
		});

		it('runs the cleanup when the renderer is released', () => {
			const cleanup = jest.fn();
			renderer.render(containerEl, [
				{
					name: 'Test recording',
					render: () => cleanup,
				},
			]);

			renderer.release();
			renderer.release();

			// Released once, no matter how often the tab is left and re-entered.
			expect(cleanup).toHaveBeenCalledTimes(1);
		});

		it('keeps rendering the rest when one cleanup throws', () => {
			const cleanup = jest.fn(() => {
				throw new Error('cleanup failed');
			});
			jest.spyOn(console, 'error').mockImplementation(() => undefined);
			renderer.render(containerEl, [
				{
					name: 'Test recording',
					render: () => cleanup,
				},
			]);

			renderer.render(containerEl, [
				{
					name: 'Debug mode',
					control: { type: 'toggle', key: 'debug' },
				},
			]);

			expect(at(renderedNames(), 0)).toBe('Debug mode');
		});
	});
});
