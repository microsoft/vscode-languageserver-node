/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */
'use strict';

import * as assert from 'assert';

import { ExecutionSummary, NotebookCell, NotebookCellKind } from '../main';

suite('NotebookCell.diff', () => {
	const cell = NotebookCell.create(NotebookCellKind.Code, 'file:///a');
	const executed = { ...cell, executionSummary: ExecutionSummary.create(1, true) };

	test('ignores distinct execution summaries with equal values', () => {
		const rebuilt = { ...cell, executionSummary: ExecutionSummary.create(1, true) };
		assert.strictEqual(NotebookCell.diff(executed, rebuilt).size, 0);
	});

	test('reports changes to execution order or success', () => {
		const reordered = { ...cell, executionSummary: ExecutionSummary.create(2, true) };
		const failed = { ...cell, executionSummary: ExecutionSummary.create(1, false) };
		assert.deepStrictEqual(NotebookCell.diff(executed, reordered), new Set(['executionSummary']));
		assert.deepStrictEqual(NotebookCell.diff(executed, failed), new Set(['executionSummary']));
	});

	test('reports added and removed execution summaries', () => {
		assert.deepStrictEqual(NotebookCell.diff(cell, executed), new Set(['executionSummary']));
		assert.deepStrictEqual(NotebookCell.diff(executed, cell), new Set(['executionSummary']));
	});
});
