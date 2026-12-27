/**
 * What the Obsidian mock has that Obsidian does not.
 *
 * A test drives and reads the mock through members the real API lacks. Code in
 * src/ that used one would work under test and fail in the app, so each is
 * named here, and `tests/unit/mocks/obsidianTypings.types.test.ts` fails the
 * type check on one that is not, and on a name that no longer exists.
 * @module tests/mocks/testHooks
 */

/**
 * The hooks each class of the mock adds. A subclass gets those of its base
 * without naming them again.
 */
export interface TestHooks {
	AbstractTextComponent: 'value' | 'changeCallback';
	App: 'bases' | 'localStorage';
	ConfirmationButton: 'handler';
	DropdownComponent: 'value' | 'changeCallback';
	Events: 'countHandlers';
	ItemView: 'actions';
	MarkdownView: 'mode';
	Menu:
		| 'click'
		| 'item'
		| 'items'
		| 'separatorsAfter'
		| 'shown'
		| 'shownAtEvent'
		| 'shownAtPosition';
	MenuItem:
		| 'checked'
		| 'click'
		| 'clickHandler'
		| 'disabled'
		| 'icon'
		| 'section'
		| 'title';
	Notice: 'addButton' | 'buttons' | 'initialMessage' | 'message' | 'timeout';
	Plugin:
		| 'editorExtensions'
		| 'invokeCliCommand'
		| 'invokeCommand'
		| 'markdownPostProcessors'
		| 'registeredCliCommands'
		| 'registeredCommands'
		| 'registeredEvents'
		| 'registeredIntervals'
		| 'registeredViews'
		| 'ribbonIcons'
		| 'settingTabs'
		| 'statusBarItems';
	QueryController: 'app';
	ProgressBarComponent: 'lineEl' | 'progressBar';
	Scope: 'handleKey';
	SecretStorage: 'deleteSecret' | 'validateId';
	SettingTab: 'renderer';
	SliderComponent: 'changeCallback' | 'instant' | 'valueEl';
	ToggleComponent: 'value' | 'changeCallback';
	Vault: 'forget' | 'seed';
	Workspace: 'app' | 'leaf' | 'seedActiveFile' | 'seedActiveView';
	WorkspaceLeaf: 'app' | 'viewState';
}

/** The exports the mock adds to the module. */
export type TestHookExports =
	| 'DEFAULT_MOCK_API_VERSION'
	| 'SECRET_ID_INVALID_MESSAGE'
	| 'BasesCorePlugin'
	| '__openSettingTab'
	| '__setApiVersion'
	| '__setRequestUrlHandler'
	| 'addObsidianDomExtensions'
	| 'menuInstances'
	| 'modalInstances'
	| 'noticeInitialText'
	| 'noticeInstances'
	| 'noticeMessages'
	| 'noticeText';
