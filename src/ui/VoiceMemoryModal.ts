/**
 * Where speaker memory is set up and looked after: the two files it needs,
 * and everyone it remembers, each of whom can be forgotten.
 * @module ui/VoiceMemoryModal
 */

import { Notice, Setting, type App } from 'obsidian';
import { errorMessage } from '../errors';
import { formatByteSize } from '../utils/formatBytes';
import type { VoiceMemory } from '../voices/VoiceMemory';
import { readsCompressedClips } from '../voices/voiceClips';
import type { KnownVoice } from '../voices/voiceMatch';
import {
	VOICE_MODEL_FILES,
	type VoiceModelFile,
} from '../voices/voiceModelFiles';
import { confirmAction } from './ConfirmModal';
import { PluginModal } from './PluginModal';

/** Setup and contents of speaker memory. */
export class VoiceMemoryModal extends PluginModal {
	/**
	 * @param app - Obsidian App
	 * @param memory - The speaker memory shown
	 */
	constructor(
		app: App,
		private readonly memory: VoiceMemory,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setDialogTitle('Remembered voices');
		void this.render();
	}

	/** Draws the dialog from what is on disk now. */
	private async render(): Promise<void> {
		const present = await Promise.all(
			VOICE_MODEL_FILES.map((file) => this.memory.files.has(file)),
		);
		const people = await this.readPeople();

		this.contentEl.empty();
		this.renderFiles(present);
		this.renderPeople(people);
	}

	/** Everyone remembered, or why they could not be read. */
	private async readPeople(): Promise<KnownVoice[] | string> {
		try {
			return await this.memory.store.people();
		} catch (error) {
			return errorMessage(error);
		}
	}

	/**
	 * Draws the two files with their download links, and the button that
	 * takes the downloads in.
	 * @param present - Whether each file is in place
	 */
	private renderFiles(present: readonly boolean[]): void {
		const complete = present.every(Boolean);

		new Setting(this.contentEl)
			.setName('Recognition files')
			.setDesc(
				complete
					? 'Voices are recognized on this device, with these files.'
					: 'Voices are recognized on this device. Download both ' +
							'files in your browser once, then add them here. ' +
							'They stay in the plugin folder.',
			)
			.setHeading();

		if (!readsCompressedClips()) {
			new Setting(this.contentEl)
				.setName('Only WAV recordings on this device')
				.setDesc(
					'It has no decoder that reads a part of a compressed ' +
						'recording, so voices in M4A, MP3 or WebM are not ' +
						'recognized here. iPhone and iPad have one since iOS 26.',
				);
		}

		VOICE_MODEL_FILES.forEach((file, index) => {
			this.renderFile(file, present[index] === true);
		});

		if (!complete) {
			this.renderPicker();
		}
	}

	/** Draws the button that takes the downloaded files in. */
	private renderPicker(): void {
		const input = this.contentEl.createEl('input', {
			type: 'file',
			attr: { multiple: 'true', 'aria-label': 'Downloaded files' },
		});
		input.hide();
		input.addEventListener('change', () => {
			void this.addFiles(Array.from(input.files ?? []));
		});

		new Setting(this.contentEl)
			.setName('Add the downloaded files')
			.addButton((button) =>
				button
					.setButtonText('Choose files')
					.setCta()
					.onClick(() => {
						input.click();
					}),
			);
	}

	/** Draws one file: in place, or its download link. */
	private renderFile(file: VoiceModelFile, present: boolean): void {
		const row = new Setting(this.contentEl)
			.setName(file.title)
			.setDesc(present ? 'Added.' : formatByteSize(file.bytes));
		if (!present) {
			row.controlEl.createEl('a', {
				text: 'Download',
				attr: { href: file.url, target: '_blank', rel: 'noopener' },
			});
		}
	}

	/**
	 * Takes the chosen files in and says which were not the right ones.
	 * @param files - The files the user chose
	 */
	private async addFiles(files: readonly File[]): Promise<void> {
		await this.runExclusive(async () => {
			try {
				for (const file of files) {
					const added = await this.memory.files.add(
						await file.arrayBuffer(),
					);
					if (!added) {
						new Notice(
							`${file.name} is not one of the two files, or its download is incomplete.`,
						);
					}
				}
			} catch (error) {
				new Notice(`Failed to add the files: ${errorMessage(error)}`);
			}
		});
		await this.render();
	}

	/**
	 * Draws everyone remembered.
	 * @param people - The people, or why they could not be read
	 */
	private renderPeople(people: KnownVoice[] | string): void {
		const unread = typeof people === 'string';
		const heading = new Setting(this.contentEl)
			.setName('People')
			.setHeading();

		if (unread) {
			heading.setDesc(
				`The remembered voices could not be read: ${people}`,
			);
		} else if (people.length === 0) {
			heading.setDesc(
				'Nobody yet. Name the speakers of a recording in Rename ' +
					'speakers, and their voices are remembered.',
			);
			return;
		} else {
			heading.setDesc(
				'A voice identifies a person. Tell the people you record ' +
					'that you keep it.',
			);
			for (const person of people) {
				this.renderPerson(person);
			}
		}

		new Setting(this.contentEl).addButton((button) =>
			button
				.setButtonText('Forget everyone')
				.setDestructive()
				.onClick(() => {
					void this.forgetEveryone();
				}),
		);
	}

	/** Draws one person with the button that forgets them. */
	private renderPerson({ name, vectors }: KnownVoice): void {
		new Setting(this.contentEl)
			.setName(name)
			.setDesc(`Voice samples: ${String(vectors.length)}`)
			.addExtraButton((button) =>
				button
					.setIcon('trash-2')
					.setTooltip(`Forget the voice of ${name}`)
					.onClick(() => {
						void this.change(() => this.memory.forgetPerson(name));
					}),
			);
	}

	/** Forgets everyone, once confirmed. */
	private async forgetEveryone(): Promise<void> {
		const confirmed = await confirmAction(this.app, {
			title: 'Forget everyone?',
			message:
				'Every remembered voice is deleted. Names in your ' +
				'transcripts stay.',
			confirmText: 'Forget everyone',
		});
		if (confirmed) {
			await this.change(() => this.memory.forgetEveryone());
		}
	}

	/** Changes what is remembered, then draws what is left. */
	private async change(edit: () => Promise<void>): Promise<void> {
		try {
			await edit();
		} catch (error) {
			new Notice(
				`Failed to change the remembered voices: ${errorMessage(error)}`,
			);
		}
		await this.render();
	}
}
