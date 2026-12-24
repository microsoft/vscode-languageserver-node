/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */
'use strict';

import * as assert from 'assert';
import { ChildProcessByStdio, spawn } from 'child_process';
import * as path from 'path';
import { Readable, Writable } from 'stream';

import { createProtocolConnection, LogMessageNotification, LogMessageParams, MessageType, ProtocolConnection } from '../main';

suite('Console of a stdio server', function () {

	this.timeout(10000);

	// The console is patched for the whole process, so the server needs a process of its own.
	const main = path.join(__dirname, '..', 'main.js');
	const script = `
		const { createConnection } = require(${JSON.stringify(main)});
		const connection = createConnection();
		connection.onRequest('test/console', ({ method, args }) => { console[method](...args); });
		connection.listen();
	`;

	let server: ChildProcessByStdio<Writable, Readable, null>;
	let client: ProtocolConnection;
	let messages: LogMessageParams[];

	setup(() => {
		server = spawn(process.execPath, ['-e', script, '--', 'server', '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
		client = createProtocolConnection(server.stdout, server.stdin);
		messages = [];
		client.onNotification(LogMessageNotification.type, (params) => { messages.push(params); });
		client.listen();
	});

	teardown(() => {
		client.dispose();
		server.kill();
	});

	function call(method: keyof Console, ...args: unknown[]): Promise<void> {
		return client.sendRequest('test/console', { method, args });
	}

	test('Format specifiers are replaced', async () => {
		await call('log', '%s took %d ms', 'parse', 12);
		await call('error', 'parse failed: %j', { code: 3 });

		assert.deepStrictEqual(messages, [
			{ type: MessageType.Log, message: 'parse took 12 ms' },
			{ type: MessageType.Error, message: 'parse failed: {"code":3}' }
		]);
	});

	test('Timers log their label and duration', async () => {
		await call('time', 'parse');
		await call('timeEnd', 'parse');

		assert.strictEqual(messages.length, 1);
		assert.match(messages[0].message, /^parse: \d/);
	});

	test('Calls are counted per label', async () => {
		await call('count');
		await call('count');
		await call('count', 'parse');
		await call('countReset');
		await call('count');
		await call('count', 'parse');

		assert.deepStrictEqual(messages.map(({ message }) => message), ['default: 1', 'default: 2', 'parse: 1', 'default: 1', 'parse: 2']);
	});

	test('Failed assertions are formatted', async () => {
		await call('assert', false);
		await call('assert', false, 'length is %d', 3);
		await call('assert', false, { length: 3 });

		assert.deepStrictEqual(messages.map(({ message }) => message), ['Assertion failed', 'Assertion failed: length is 3', 'Assertion failed { length: 3 }']);
	});

	test('dirxml does not write to stdout', async () => {
		await call('dirxml', { length: 3 });

		assert.deepStrictEqual(messages, [{ type: MessageType.Log, message: '{ length: 3 }' }]);
	});
});
