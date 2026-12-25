/**
 * Regression guard for the tooltip of the recordings table in Bases. Obsidian
 * shows the aria-label of any element as a tooltip unless --no-tooltip is set
 * on it, so the name the table has for screen readers stood over every row.
 * jsdom has no such handler, so these tests pin the declarations.
 * @module tests/unit/recordingsTableStyles.test
 */

import { RECORDINGS_BASE } from '../helpers/selectors';
import { ruleBody } from '../helpers/stylesheet';

describe('recordings table styles', () => {
	it.each([
		{ part: 'none for the table', suffix: '', off: 'true' },
		{ part: 'one for what is inside it', suffix: ' > *', off: 'false' },
	])('leave a tooltip: $part', ({ suffix, off }) => {
		expect(ruleBody(`${RECORDINGS_BASE.table}${suffix}`)).toContain(
			`--no-tooltip: ${off};`,
		);
	});
});
