/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import {
	integer, uinteger, Range, Position, Hover, MarkedString, TextEdit, ColorPresentation, FoldingRange, Location, DiagnosticRelatedInformation, Diagnostic, Command,
	InlineValueText, InlineValueVariableLookup, InlineValueEvaluatableExpression,
	WorkspaceChange, WorkspaceEdit, TextDocumentEdit, TextDocumentIdentifier, VersionedTextDocumentIdentifier, OptionalVersionedTextDocumentIdentifier, TextDocumentItem,
	CodeActionContext, CodeLens, FormattingOptions, DocumentLink, InlineValueContext, TextDocument
} from '../main';

suite('Type guards', () => {
	test('integer.is', () => {
		assert.strictEqual(integer.is(1.5), false);
		assert.strictEqual(integer.is(-0.5), false);
		assert.strictEqual(integer.is(integer.MIN_VALUE), true);
		assert.strictEqual(integer.is(integer.MAX_VALUE), true);
		assert.strictEqual(integer.is(integer.MIN_VALUE - 1), false);
		assert.strictEqual(integer.is(integer.MAX_VALUE + 1), false);
	});
	test('uinteger.is', () => {
		assert.strictEqual(uinteger.is(0.5), false);
		assert.strictEqual(uinteger.is(0), true);
		assert.strictEqual(uinteger.is(uinteger.MAX_VALUE), true);
		assert.strictEqual(uinteger.is(-1), false);
		assert.strictEqual(uinteger.is(uinteger.MAX_VALUE + 1), false);
	});
	test('VersionedTextDocumentIdentifier.is rejects fractional versions', () => {
		assert.strictEqual(VersionedTextDocumentIdentifier.is({ uri: 'file:///a', version: -1.5 }), false);
	});
	suite('Position.is', () => {
		test('Position', () => {
			const position: Position = {
				line: 0,
				character: 0
			};
			assert.strictEqual(Position.is(position), true);
		});
		test('fractional line or character', () => {
			assert.strictEqual(Position.is({ line: 1.5, character: 0 }), false);
			assert.strictEqual(Position.is({ line: 0, character: 0.5 }), false);
		});
		test('empty object', () => {
			const position = {};
			assert.strictEqual(Position.is(position), false);
		});
		test('missing character', () => {
			const position = {
				line: 0,
			};
			assert.strictEqual(Position.is(position), false);
		});
		test('null', () => {
			const position = null;
			assert.strictEqual(Position.is(position), false);
		});
		test('undefined', () => {
			const position = undefined;
			assert.strictEqual(Position.is(position), false);
		});
	});
	suite('Range.is', () => {
		test('Range', () => {
			const range: Range = {
				start: {
					line: 0,
					character: 0
				},
				end: {
					line: 1,
					character: 1
				}
			};
			assert.strictEqual(Range.is(range), true);
		});
		test('empty object', () => {
			const range = {};
			assert.strictEqual(Range.is(range), false);
		});
		test('null', () => {
			const range = null;
			assert.strictEqual(Range.is(range), false);
		});
		test('undefined', () => {
			const range = undefined;
			assert.strictEqual(Range.is(range), false);
		});
	});
	suite('FoldingRange.is', () => {
		test('FoldingRange', () => {
			assert.strictEqual(FoldingRange.is(FoldingRange.create(0, 1)), true);
		});
		test('missing endLine', () => {
			const foldingRange = {
				startLine: 0
			};
			assert.strictEqual(FoldingRange.is(foldingRange), false);
		});
	});
	suite('MarkedString.is', () => {
		test('string', () => {
			const markedString = 'test';
			assert.strictEqual(MarkedString.is(markedString), true);
		});
		test('language and value', () => {
			const markedString = { language: 'foo', value: 'test' };
			assert.strictEqual(MarkedString.is(markedString), true);
		});
		test('null', () => {
			const markedString = null;
			assert.strictEqual(MarkedString.is(markedString), false);
		});
		test('undefined', () => {
			const markedString = undefined;
			assert.strictEqual(MarkedString.is(markedString), false);
		});
	});
	suite('Hover.is', () => {
		test('string contents', () => {
			const hover = {
				contents: 'test'
			};
			assert.strictEqual(Hover.is(hover), true);
		});
		test('MarkupContent contents', () => {
			const hover = {
				contents: {
					kind: 'plaintext',
					value: 'test'
				}
			};
			assert.strictEqual(Hover.is(hover), true);
		});
		test('MarkupContent contents array', () => {
			const hover = {
				contents: [{
					kind: 'plaintext',
					value: 'test'
				}]
			};
			assert.strictEqual(Hover.is(hover), false);
		});
		test('contents array', () => {
			const hover = {
				contents: [
					'test',
					{
						language: 'foo',
						value: 'test'
					}
				]
			};
			assert.strictEqual(Hover.is(hover), true);
		});
		test('null range', () => {
			const hover = {
				contents: 'test',
				range: null
			};
			assert.strictEqual(Hover.is(hover), false);
		});
		test('null contents', () => {
			const hover = {
				contents: null
			};
			assert.strictEqual(Hover.is(hover), false);
		});
		test('contents array with null', () => {
			const hover = {
				contents: [null]
			};
			assert.strictEqual(Hover.is(hover), false);
		});
		test('null', () => {
			const hover = null;
			assert.strictEqual(Hover.is(hover), false);
		});
		test('undefined', () => {
			const hover = undefined;
			assert.strictEqual(Hover.is(hover), false);
		});
	});
	suite('TextEdit.is', () => {
		test('string contents, range defined', () => {
			const edit = {
				newText: 'test',
				range: Range.create(Position.create(0, 0), Position.create(0, 1)),
			};
			assert.strictEqual(TextEdit.is(edit), true);
		});
		test('string contents, range undefined', () => {
			const edit = {
				newText: 'test',
				range: undefined,
			};
			assert.strictEqual(TextEdit.is(edit), false);
		});
		test('string contents, range null', () => {
			const edit = {
				newText: 'test',
				range: null,
			};
			assert.strictEqual(TextEdit.is(edit), false);
		});
		test('null contents, range defined', () => {
			const edit = {
				contents: null,
				range: Range.create(Position.create(0, 0), Position.create(0, 1)),
			};
			assert.strictEqual(TextEdit.is(edit), false);
		});
		test('undefined contents, range defined', () => {
			const edit = {
				contents: undefined,
				range: Range.create(Position.create(0, 0), Position.create(0, 1)),
			};
			assert.strictEqual(TextEdit.is(edit), false);
		});
		test('null', () => {
			const edit = null;
			assert.strictEqual(TextEdit.is(edit), false);
		});
		test('undefined', () => {
			const edit = undefined;
			assert.strictEqual(TextEdit.is(edit), false);
		});
	});
	suite('WorkspaceEdit.is', () => {
		const uri = 'file:///a';
		const edit = TextEdit.insert(Position.create(0, 0), 'text');
		const textDocument = { uri, version: null };

		test('requires changes or documentChanges and validates both when present', () => {
			assert.strictEqual(WorkspaceEdit.is({}), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: {} }), true);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [] }), true);
			assert.strictEqual(WorkspaceEdit.is({ changes: 42, documentChanges: [] }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: {}, documentChanges: [null] }), false);
		});
		test('rejects malformed changes and text edits', () => {
			assert.strictEqual(WorkspaceEdit.is({ changes: 42 }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: null }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: [] }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: { [uri]: edit } }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: { [uri]: [edit, { newText: 'missing range' }] } }), false);
		});
		test('validates the change annotation map and its entries', () => {
			assert.strictEqual(WorkspaceEdit.is({ changes: {}, changeAnnotations: null }), false);
			assert.strictEqual(WorkspaceEdit.is({ changes: {}, changeAnnotations: [] }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [], changeAnnotations: { a: null } }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [], changeAnnotations: { a: { label: 42 } } }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [], changeAnnotations: { a: { label: 'Rename' } } }), true);
		});
		test('requires records for changes and change annotations', () => {
			for (const value of [new Date(0), new Map()]) {
				assert.strictEqual(WorkspaceEdit.is({ changes: value }), false);
				assert.strictEqual(WorkspaceEdit.is({ documentChanges: [], changeAnnotations: value }), false);
			}
			const plain = new WorkspaceChange();
			plain.getTextEditChange(uri).add(edit);
			assert.strictEqual(WorkspaceEdit.is(plain.edit), true);
			const annotated = new WorkspaceChange();
			annotated.getTextEditChange(textDocument).insert(edit.range.start, 'text', { label: 'Rename' });
			assert.strictEqual(WorkspaceEdit.is(annotated.edit), true);
		});
		test('rejects non-array documentChanges', () => {
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: {} }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: null }), false);
		});
		test('rejects malformed document changes', () => {
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [null] }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [{ kind: 'unknown', uri }] }), false);
		});
		test('rejects sparse edit arrays', () => {
			assert.strictEqual(WorkspaceEdit.is({ changes: { [uri]: new Array(1) } }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: new Array(1) }), false);
		});
		test('validates entries without calling an overridden every', () => {
			const invalid = Object.assign([null], { every: false });
			assert.strictEqual(WorkspaceEdit.is({ changes: { [uri]: invalid } }), false);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: invalid }), false);
		});
		test('accepts text document edits with an unrelated kind', () => {
			for (const kind of [0, 'text']) {
				const documentEdit = { textDocument, edits: [edit], kind };
				assert.strictEqual(WorkspaceEdit.is({ documentChanges: [documentEdit] }), true);
			}
		});
		test('validates nested text edits and snippet edits', () => {
			const snippet = { range: edit.range, snippet: { kind: 'snippet', value: '$1' } };
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [{ textDocument, edits: [edit, snippet] }] }), true);
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [{ textDocument, edits: [edit, null] }] }), false);
		});
		test('validates annotation IDs on document edits', () => {
			const snippet = { range: edit.range, snippet: { kind: 'snippet', value: '$1' } };
			for (const entry of [edit, snippet]) {
				for (const annotationId of [null, { label: 'Rename' }]) {
					const edits = [{ ...entry, annotationId }];
					assert.strictEqual(WorkspaceEdit.is({ documentChanges: [{ textDocument, edits }] }), false);
				}
				assert.strictEqual(TextDocumentEdit.is({ textDocument, edits: [{ ...entry, annotationId: 'a' }] }), true);
			}
		});
		test('ignores extra annotation IDs on plain changes', () => {
			const plainEdit = { ...edit, annotationId: { label: 'Rename' } };
			assert.strictEqual(WorkspaceEdit.is({ changes: { [uri]: [plainEdit] } }), true);
		});
		test('accepts mixed document changes and rejects invalid file options', () => {
			const create = { kind: 'create', uri };
			const rename = { kind: 'rename', oldUri: uri, newUri: 'file:///b' };
			const del = { kind: 'delete', uri: rename.newUri };
			const documentEdit = { textDocument, edits: [edit] };
			assert.strictEqual(WorkspaceEdit.is({ documentChanges: [create, documentEdit, rename, del] }), true);
			for (const operation of [create, rename, del]) {
				const invalid = { ...operation, options: null };
				assert.strictEqual(WorkspaceEdit.is({ documentChanges: [invalid] }), false);
				assert.strictEqual(WorkspaceEdit.is({ documentChanges: [{ ...documentEdit, ...invalid }] }), false);
			}
		});
	});
	suite('InlineValue', () => {
		const range = Range.create(0, 0, 0, 1);
		test('InlineValueText', () => {
			const value = InlineValueText.create(range, '42');
			assert.strictEqual(InlineValueText.is(value), true);
			assert.strictEqual(InlineValueVariableLookup.is(value), false);
			assert.strictEqual(InlineValueEvaluatableExpression.is(value), false);
		});
		test('InlineValueVariableLookup', () => {
			for (const value of [InlineValueVariableLookup.create(range, 'x', true), InlineValueVariableLookup.create(range, undefined, false)]) {
				assert.strictEqual(InlineValueText.is(value), false);
				assert.strictEqual(InlineValueVariableLookup.is(value), true);
				assert.strictEqual(InlineValueEvaluatableExpression.is(value), false);
			}
		});
		test('InlineValueEvaluatableExpression', () => {
			const withUnknownProperty = { range, unknown: true };
			for (const value of [InlineValueEvaluatableExpression.create(range, 'x + 1'), InlineValueEvaluatableExpression.create(range, undefined), { range }, withUnknownProperty]) {
				assert.strictEqual(InlineValueText.is(value), false);
				assert.strictEqual(InlineValueVariableLookup.is(value), false);
				assert.strictEqual(InlineValueEvaluatableExpression.is(value), true);
			}
		});
		test('null and undefined', () => {
			for (const value of [null, undefined]) {
				assert.strictEqual(InlineValueText.is(value), false);
				assert.strictEqual(InlineValueVariableLookup.is(value), false);
				assert.strictEqual(InlineValueEvaluatableExpression.is(value), false);
			}
		});
	});
	suite('ColorPresentation.is', () => {
		test('with textEdit', () => {
			const presentation = ColorPresentation.create('red', TextEdit.insert(Position.create(0, 0), 'red'));
			assert.strictEqual(ColorPresentation.is(presentation), true);
		});
	});
	suite('null and undefined', () => {
		const range = Range.create(0, 0, 0, 1);
		const guards: [string, (value: any) => boolean, any][] = [
			['DiagnosticRelatedInformation', DiagnosticRelatedInformation.is, DiagnosticRelatedInformation.create(Location.create('file:///a', range), 'message')],
			['Diagnostic', Diagnostic.is, Diagnostic.create(range, 'message')],
			['Command', Command.is, Command.create('title', 'command')],
			['WorkspaceEdit', WorkspaceEdit.is, { changes: { 'file:///a': [TextEdit.del(range)] } }],
			['TextDocumentEdit', TextDocumentEdit.is, TextDocumentEdit.create(OptionalVersionedTextDocumentIdentifier.create('file:///a', null), [])],
			['TextDocumentIdentifier', TextDocumentIdentifier.is, TextDocumentIdentifier.create('file:///a')],
			['VersionedTextDocumentIdentifier', VersionedTextDocumentIdentifier.is, VersionedTextDocumentIdentifier.create('file:///a', 1)],
			['OptionalVersionedTextDocumentIdentifier', OptionalVersionedTextDocumentIdentifier.is, OptionalVersionedTextDocumentIdentifier.create('file:///a', null)],
			['TextDocumentItem', TextDocumentItem.is, TextDocumentItem.create('file:///a', 'plaintext', 1, 'text')],
			['CodeActionContext', CodeActionContext.is, CodeActionContext.create([])],
			['CodeLens', CodeLens.is, CodeLens.create(range)],
			['FormattingOptions', FormattingOptions.is, FormattingOptions.create(4, true)],
			['DocumentLink', DocumentLink.is, DocumentLink.create(range)],
			['InlineValueContext', InlineValueContext.is, InlineValueContext.create(1, range)],
			['TextDocument', TextDocument.is, TextDocument.create('file:///a', 'plaintext', 1, 'text')],
		];
		for (const [label, is, valid] of guards) {
			test(label, () => {
				assert.strictEqual(is(valid), true);
				assert.strictEqual(is(null), false);
				assert.strictEqual(is(undefined), false);
			});
		}
		test('nested null', () => {
			assert.strictEqual(CodeLens.is({ range, command: null }), false);
			assert.strictEqual(Diagnostic.is({ range, message: 'message', relatedInformation: [null] }), false);
			assert.strictEqual(CodeActionContext.is({ diagnostics: [null] }), false);
		});
	});
});
