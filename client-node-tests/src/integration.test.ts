/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as path from 'path';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import * as lsclient from 'vscode-languageclient/node';
import * as proto from 'vscode-languageserver-protocol';
import { MemoryFileSystemProvider } from './memoryFileSystemProvider';
import { vsdiag, DiagnosticProviderMiddleware } from 'vscode-languageclient';

namespace GotNotifiedRequest {
	export const method: 'testing/gotNotified' = 'testing/gotNotified';
	export const type = new lsclient.RequestType<string, boolean, void>(method);
}

namespace ClearNotifiedRequest {
	export const method: 'testing/clearNotified' = 'testing/clearNotified';
	export const type = new lsclient.RequestType<string, void, void>(method);
}

namespace SetDiagnosticsNotification {
	export const method: 'testing/setDiagnostics' = 'testing/setDiagnostics';
	export const type = new lsclient.NotificationType<proto.DocumentDiagnosticReport>(method);
}

/**
 * A custom request to get a list of all text sync notifications that the server
 * has been sent.
 *
 * Implemented in textSyncServer.ts
 */
namespace GetNotificationsRequest {
	export type NotificationData = { method: string; params: any };
	export const method: 'testing/getNotifications' = 'testing/getNotifications';
	export const type = new lsclient.RequestType0<NotificationData[], void>(method);
}

async function revertAllDirty(): Promise<void> {
	return vscode.commands.executeCommand('_workbench.revertAllDirty');
}

function positionEqual(pos: vscode.Position, l: number, c: number): void {
	assert.strictEqual(pos.line, l);
	assert.strictEqual(pos.character, c);
}


function rangeEqual(range: vscode.Range, sl: number, sc: number, el: number, ec: number): void {
	assert.strictEqual(range.start.line, sl);
	assert.strictEqual(range.start.character, sc);
	assert.strictEqual(range.end.line, el);
	assert.strictEqual(range.end.character, ec);
}

function colorEqual(color: vscode.Color, red: number, green: number, blue: number, alpha: number): void {
	assert.strictEqual(color.red, red);
	assert.strictEqual(color.green, green);
	assert.strictEqual(color.blue, blue);
	assert.strictEqual(color.alpha, alpha);
}

function uriEqual(actual: vscode.Uri, expected: vscode.Uri): void {
	assert.strictEqual(actual.toString(), expected.toString());
}

function isArray<T>(value: Array<T> | undefined | null, clazz: any = undefined, length: number = 1): asserts value is Array<T> {
	assert.ok(Array.isArray(value), `value is array`);
	assert.strictEqual(value!.length, length, 'value has given length');
	if (clazz !== undefined && length > 0) {
		assert.ok(value![0] instanceof clazz);
	}
}

function isDefined<T>(value: T | undefined | null): asserts value is Exclude<T, undefined | null> {
	if (value === undefined || value === null) {
		throw new Error(`Value is null or undefined`);
	}
}

function isInstanceOf<T>(value: T, clazz: any): asserts value is Exclude<T, undefined | null> {
	assert.ok(value instanceof clazz);
}

function isFullDocumentDiagnosticReport(value: vsdiag.DocumentDiagnosticReport): asserts value is vsdiag.FullDocumentDiagnosticReport {
	assert.ok(value.kind === vsdiag.DocumentDiagnosticReportKind.full);
}

function waitForNextTurn(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function processExists(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitForProcessExit(pid: number, timeout: number): Promise<void> {
	const start = Date.now();
	while (processExists(pid)) {
		if (Date.now() - start > timeout) {
			throw new Error(`Process ${pid} did not exit within ${timeout} ms.`);
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

const NativePromise = Promise;

/**
 * A Promise implementation without `finally`, like the pre ES2018 polyfills
 * that other code in a shared extension host can install as the global `Promise`.
 */
class PromiseWithoutFinally<T> implements PromiseLike<T> {

	private readonly promise: Promise<T>;

	constructor(executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: any) => void) => void) {
		this.promise = new NativePromise<T>(executor);
	}

	public then<R1 = T, R2 = never>(onfulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null, onrejected?: ((reason: any) => R2 | PromiseLike<R2>) | null): PromiseWithoutFinally<R1 | R2> {
		return PromiseWithoutFinally.from(this.promise.then(onfulfilled, onrejected));
	}

	public catch<R = never>(onrejected?: ((reason: any) => R | PromiseLike<R>) | null): PromiseWithoutFinally<T | R> {
		return PromiseWithoutFinally.from(this.promise.catch(onrejected));
	}

	public static resolve<T>(value?: T | PromiseLike<T>): PromiseWithoutFinally<T> {
		return new PromiseWithoutFinally<T>(resolve => resolve(value as T));
	}

	public static reject<T = never>(reason?: any): PromiseWithoutFinally<T> {
		return new PromiseWithoutFinally<T>((_resolve, reject) => reject(reason));
	}

	public static all(values: Iterable<unknown>): PromiseWithoutFinally<unknown[]> {
		return PromiseWithoutFinally.from(NativePromise.all(values));
	}

	public static race(values: Iterable<unknown>): PromiseWithoutFinally<unknown> {
		return PromiseWithoutFinally.from(NativePromise.race(values));
	}

	private static from<T>(promise: Promise<T>): PromiseWithoutFinally<T> {
		return new PromiseWithoutFinally<T>((resolve, reject) => promise.then(resolve, reject));
	}
}

/**
 * Runs the synchronous part of `callback` while the global `Promise` is
 * replaced by `PromiseWithoutFinally`. The original is restored before
 * `callback` returns so that other code in the test host is not affected.
 */
function withPromiseWithoutFinally<T>(callback: () => T): T {
	const global = globalThis as { Promise: PromiseConstructor };
	global.Promise = PromiseWithoutFinally as unknown as PromiseConstructor;
	try {
		return callback();
	} finally {
		global.Promise = NativePromise;
	}
}

interface FoldingRangeTestFeature {
	getRegistration(documentSelector: lsclient.DocumentSelector | undefined, capability: undefined | lsclient.FoldingRangeOptions | (lsclient.FoldingRangeRegistrationOptions & lsclient.StaticRegistrationOptions)): [string | undefined, (lsclient.FoldingRangeRegistrationOptions & { documentSelector: lsclient.DocumentSelector }) | undefined];
	getRegistrationOptions(documentSelector: lsclient.DocumentSelector | undefined, capability: undefined | lsclient.FoldingRangeOptions) : (lsclient.FoldingRangeRegistrationOptions & { documentSelector: lsclient.DocumentSelector }) | undefined;
}

suite ('Client Features', () => {

	const documentSelector: lsclient.DocumentSelector = [{ scheme: 'lsptests', language: 'bat' }];

	function createClient(selector: lsclient.DocumentSelector | undefined): lsclient.LanguageClient {
		const serverModule = path.join(__dirname, './servers/nullServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};

		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector: selector,
			synchronize: {},
			initializationOptions: {},
			middleware: {},
		};
		(clientOptions as ({ $testMode?: boolean })).$testMode = true;

		const result = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		result.registerProposedFeatures();
		return result;
	}

	test('Document Selector - Client only', () => {
		const client = createClient(documentSelector);

		const feature = client.getFeature(lsclient.FoldingRangeRequest.method) as unknown as FoldingRangeTestFeature;
		{
			const [, options] = feature.getRegistration(documentSelector, {});
			isDefined(options);
			const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
			assert.strictEqual(filter.scheme, 'lsptests');
			assert.strictEqual(filter.language, 'bat');
		}

		{
			const options = feature.getRegistrationOptions(documentSelector, {});
			isDefined(options);
			const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
			assert.strictEqual(filter.scheme, 'lsptests');
			assert.strictEqual(filter.language, 'bat');
		}
	});

	test('Document Selector - Server null', () => {
		const client = createClient(documentSelector);

		const feature = client.getFeature(lsclient.FoldingRangeRequest.method) as unknown as FoldingRangeTestFeature;
		const [, options] = feature.getRegistration(documentSelector, { documentSelector: null });
		isDefined(options);
		const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
		assert.strictEqual(filter.scheme, 'lsptests');
		assert.strictEqual(filter.language, 'bat');
	});

	test('Document Selector - Client and server', () => {
		const client = createClient(documentSelector);

		const feature = client.getFeature(lsclient.FoldingRangeRequest.method) as unknown as FoldingRangeTestFeature;
		{
			const [, options] = feature.getRegistration(documentSelector, { documentSelector: [{ scheme: 'file', language: 'test' }] });
			isDefined(options);
			const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
			assert.strictEqual(filter.scheme, 'file');
			assert.strictEqual(filter.language, 'test');
		}

		{
			// Note that the old registration spec has no support for providing a document selector.
			// So ensure that even if we pass one in we will not honor it.
			const options = feature.getRegistrationOptions(documentSelector, { documentSelector: [{ scheme: 'file', language: 'test' }] } as any);
			isDefined(options);
			const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
			assert.strictEqual(filter.scheme, 'lsptests');
			assert.strictEqual(filter.language, 'bat');
		}
	});

	test('Document Selector - Server only', () => {
		const client = createClient(undefined);

		const feature = client.getFeature(lsclient.FoldingRangeRequest.method) as unknown as FoldingRangeTestFeature;
		const [, options] = feature.getRegistration(undefined, { documentSelector: [{ scheme: 'file', language: 'test' }] });
		isDefined(options);
		const filter = options.documentSelector[0] as lsclient.TextDocumentFilter;
		assert.strictEqual(filter.scheme, 'file');
		assert.strictEqual(filter.language, 'test');
	});
});

suite('Server output', () => {

	test('Custom stdio handlers', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/nullServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		let stdoutCalled = false;
		let stderrCalled = false;
		const expected: { outputChannel?: vscode.LogOutputChannel } = {};
		const clientOptions: lsclient.LanguageClientOptions = {
			stdioOptions: {
				stdout: (input, outputChannel) => {
					assert.strictEqual(typeof input.on, 'function');
					assert.strictEqual(outputChannel, expected.outputChannel);
					stdoutCalled = true;
				},
				stderr: (input, outputChannel) => {
					assert.strictEqual(typeof input.on, 'function');
					assert.strictEqual(outputChannel, expected.outputChannel);
					stderrCalled = true;
				}
			}
		};
		const client = new lsclient.LanguageClient('test output', 'Test Output Language Server', serverOptions, clientOptions);
		expected.outputChannel = client.outputChannel;

		await client.start();
		assert.strictEqual(stdoutCalled, true);
		assert.strictEqual(stderrCalled, true);
		await client.stop();
	});

	test('JSON-RPC diagnostics are routed to the output channel', async () => {
		const serverModule = path.join(__dirname, './servers/customServer.js');
		const serverOptions: lsclient.ServerOptions = {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		};
		const client = new lsclient.LanguageClient('test diagnostics', 'Test Diagnostics Language Server', serverOptions, {});
		assert.strictEqual((client as any)._outputChannel, undefined, 'no output channel should exist before the client is used');

		const errorLog = sinon.spy(client, 'error');
		await client.start();

		// A throwing notification handler makes the jsonrpc connection catch the
		// error and log a diagnostic through the shared logger.
		client.onNotification('notification', () => {
			throw new Error('boom');
		});
		await client.sendRequest('triggerNotification');

		// The diagnostic must go through the client's guarded error() method (which
		// respects shouldLogToOutputChannel()) rather than straight to the output
		// channel or console, so a diagnostic that arrives after shutdown can't
		// recreate a disposed channel.
		assert.ok(errorLog.calledOnce, 'expected exactly one diagnostic to be logged');
		assert.ok(/boom/.test(errorLog.firstCall.args[0]), 'expected the handler failure diagnostic');
		assert.strictEqual(errorLog.firstCall.args[2], false, 'protocol diagnostics must not force a notification popup');

		await client.stop();
	});

	test('JSON-RPC diagnostics after stop() do not recreate the output channel', async () => {
		const serverModule = path.join(__dirname, './servers/customServer.js');
		const serverOptions: lsclient.ServerOptions = {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		};
		const client = new lsclient.LanguageClient('test diagnostics after stop', 'Test Diagnostics After Stop Language Server', serverOptions, {});
		await client.start();
		// client.start() already creates the output channel as a side effect of
		// wiring up the trace log level listener, independent of any diagnostic.
		assert.notStrictEqual((client as any)._outputChannel, undefined);
		await client.stop();
		assert.strictEqual((client as any)._outputChannel, undefined, 'stop() must dispose and clear the output channel');

		// Simulate a diagnostic that is logged after the client considers itself
		// stopped. shouldLogToOutputChannel() must suppress it so a disposed
		// channel is not recreated for a client that is no longer running.
		client.error('late diagnostic', undefined, false);
		assert.strictEqual((client as any)._outputChannel, undefined, 'a diagnostic logged after stop() must not recreate the output channel');
	});
});

suite('Client restart', () => {

	const testExtensionOutputChannelId = 'ms-vscode.test-extension';
	const outputChannels: vscode.LogOutputChannel[] = [];

	setup(async () => {
		await closeAllEditors();
	});

	teardown(async () => {
		for (const outputChannel of outputChannels.splice(0)) {
			outputChannel.hide();
			outputChannel.dispose();
		}
		await closeAllEditors();
	});

	function createTestOutputChannel(name: string): vscode.LogOutputChannel {
		const outputChannel = vscode.window.createOutputChannel(name, { log: true });
		outputChannels.push(outputChannel);
		return outputChannel;
	}

	function createRestartClient(outputChannelName: string): lsclient.LanguageClient {
		const serverModule = path.join(__dirname, './servers/nullServer.js');
		const serverOptions: lsclient.ServerOptions = {
			module: serverModule,
			transport: lsclient.TransportKind.ipc
		};
		const clientOptions: lsclient.LanguageClientOptions = {
			outputChannelId: testExtensionOutputChannelId,
			outputChannelName
		};
		return new lsclient.LanguageClient(`test-restart-${outputChannelName.toLowerCase()}`, 'Test Restart Language Server', serverOptions, clientOptions);
	}

	class RestartVisibilityTestLanguageClient extends lsclient.LanguageClient {

		public constructor(outputChannel: vscode.LogOutputChannel, outputChannelId: string | undefined, clientId: string = 'test-restart') {
			const clientOptions: lsclient.LanguageClientOptions = { outputChannel };
			if (outputChannelId !== undefined) {
				clientOptions.outputChannelId = outputChannelId;
			}
			super(clientId, 'Test Restart Language Server', { module: 'unused', transport: lsclient.TransportKind.ipc }, clientOptions);
		}

		public isTestOutputChannelVisible(): boolean {
			return this.isOutputChannelVisible();
		}
	}

	function sanitizeOutputChannelResourceSegment(value: string): string {
		return value.replace(/[\\/:\*\?"<>\|]/g, '');
	}

	function getOutputChannelResourceName(id: string, name: string): string {
		const resourceId = sanitizeOutputChannelResourceSegment(id);
		const resourceName = sanitizeOutputChannelResourceSegment(name);
		return `${resourceId}.${resourceName}.log`;
	}

	function matchesOutputChannelResource(resource: string, outputChannelResource: string): boolean {
		const normalizedResource = resource.replace(/\\/g, '/');
		return normalizedResource === outputChannelResource || normalizedResource.endsWith(`/${outputChannelResource}`) || normalizedResource.endsWith(`:${outputChannelResource}`);
	}

	function isOutputChannelVisible(id: string, name: string): boolean {
		const outputChannelResource = getOutputChannelResourceName(id, name);
		return vscode.window.visibleTextEditors.some(editor => {
			if (editor.document.uri.scheme !== 'output') {
				return false;
			}
			return matchesOutputChannelResource(editor.document.uri.toString(true), outputChannelResource) || matchesOutputChannelResource(editor.document.fileName, outputChannelResource);
		});
	}

	async function waitForOutputChannelVisible(id: string, name: string): Promise<void> {
		await waitUntil(() => isOutputChannelVisible(id, name), `Output channel ${getOutputChannelResourceName(id, name)} did not become visible.`);
	}

	async function waitUntil(condition: () => boolean, message: string, timeout: number = 5000): Promise<void> {
		const start = Date.now();
		while (!condition()) {
			if (Date.now() - start > timeout) {
				throw new Error(message);
			}
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}

	async function closeAllEditors(): Promise<void> {
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		await waitForNextTurn();
	}

	async function stopQuietly(client: lsclient.LanguageClient): Promise<void> {
		try {
			await client.stop();
		} catch {
			// The test may fail before the client starts; keep cleanup from masking the assertion.
		}
	}

	test('Preserves output channel visibility after restart', async () => {
		const outputChannelName = 'RestartVisible';
		const client = createRestartClient(outputChannelName);
		try {
			await client.start();
			client.outputChannel.appendLine('visible before restart');
			client.outputChannel.show(true);
			await waitForOutputChannelVisible(testExtensionOutputChannelId, outputChannelName);

			await client.restart();

			await waitForOutputChannelVisible(testExtensionOutputChannelId, outputChannelName);
		} finally {
			await stopQuietly(client);
		}
	});

	test('Does not restore hidden output channel after restart', async () => {
		const outputChannelName = 'RestartHidden';
		const client = createRestartClient(outputChannelName);
		try {
			await client.start();
			assert.strictEqual(isOutputChannelVisible(testExtensionOutputChannelId, outputChannelName), false);

			await client.restart();
			await waitForNextTurn();

			assert.strictEqual(isOutputChannelVisible(testExtensionOutputChannelId, outputChannelName), false);
		} finally {
			await stopQuietly(client);
		}
	});

	test('Detects visible output channel by normalized log channel id', async () => {
		const outputChannel = createTestOutputChannel('ESLint');
		const client = new RestartVisibilityTestLanguageClient(outputChannel, testExtensionOutputChannelId);

		outputChannel.appendLine('visible output');
		outputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'ESLint');

		assert.strictEqual(client.isTestOutputChannelVisible(), true);
	});

	test('Uses language client id as the default output channel id', async () => {
		const outputChannel = createTestOutputChannel('RestartDefault');
		const client = new RestartVisibilityTestLanguageClient(outputChannel, undefined, testExtensionOutputChannelId);

		outputChannel.appendLine('visible output');
		outputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'RestartDefault');

		assert.strictEqual(client.isTestOutputChannelVisible(), true);
	});

	test('Does not match the same output channel name from another extension', async () => {
		const outputChannel = createTestOutputChannel('ESLint');
		const client = new RestartVisibilityTestLanguageClient(outputChannel, 'dbaeumer.vscode-eslint');

		outputChannel.appendLine('visible output');
		outputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'ESLint');

		assert.strictEqual(client.isTestOutputChannelVisible(), false);
	});

	test('Does not match output channel names with different casing', async () => {
		const visibleOutputChannel = createTestOutputChannel('server');
		const clientOutputChannel = createTestOutputChannel('Server');
		const client = new RestartVisibilityTestLanguageClient(clientOutputChannel, testExtensionOutputChannelId);

		visibleOutputChannel.appendLine('visible output');
		visibleOutputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'server');

		assert.strictEqual(client.isTestOutputChannelVisible(), false);
	});

	test('Does not match another visible output channel by substring', async () => {
		const visibleOutputChannel = createTestOutputChannel('Other');
		const clientOutputChannel = createTestOutputChannel('ESLint');
		const client = new RestartVisibilityTestLanguageClient(clientOutputChannel, testExtensionOutputChannelId);

		visibleOutputChannel.appendLine('visible output');
		visibleOutputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'Other');

		assert.strictEqual(client.isTestOutputChannelVisible(), false);
	});

	test('Detects output channels with VS Code sanitized log file names', async () => {
		const outputChannel = createTestOutputChannel('C/C++');
		const client = new RestartVisibilityTestLanguageClient(outputChannel, testExtensionOutputChannelId);

		outputChannel.appendLine('visible output');
		outputChannel.show(true);
		await waitForOutputChannelVisible(testExtensionOutputChannelId, 'C/C++');

		assert.strictEqual(client.isTestOutputChannelVisible(), true);
	});
});

suite('Socket transport', () => {

	test('Uses an OS-assigned port when transport.port is 0', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/nullServer.js'),
			transport: { kind: lsclient.TransportKind.socket, port: 0 },
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('socket zero', 'Socket Transport (port=0)', serverOptions, clientOptions);
		await client.start();
		// If the client had passed --socket=0 to the server (the pre-fix bug), the server
		// would either fail to connect or listen on a different random port, and start()
		// would time out. Reaching this line proves the actual bound port was handed over.
		await client.stop();
	});

	test('start() rejects if the server process exits before connecting', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/exitBeforeConnectServer.js'),
			transport: { kind: lsclient.TransportKind.socket, port: 0 },
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('socket exit before connect', 'Socket Transport (exits before connecting)', serverOptions, clientOptions);
		// Before the fix start() would hang forever since the client only waited on
		// the socket connection and never observed the server process exiting first.
		await assert.rejects(async () => {
			await client.start();
		}, /Server process exited before the connection could be established/);
	}).timeout(5000);

	test('start() rejects if the executable server process exits before connecting', async () => {
		const serverOptions: lsclient.ServerOptions = {
			command: process.execPath,
			args: [path.join(__dirname, './servers/exitBeforeConnectServer.js')],
			// The tests run inside Electron, so process.execPath must be told to behave like node.
			options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
			transport: { kind: lsclient.TransportKind.socket, port: 0 },
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('socket executable exit before connect', 'Socket Transport (executable exits before connecting)', serverOptions, clientOptions);
		// Covers the Executable branch (the command + socket path from #1586), which is separate from the NodeModule branch above.
		await assert.rejects(async () => {
			await client.start();
		}, /Server process exited before the connection could be established/);
	}).timeout(5000);
});

suite('Pipe transport', () => {

	test('start() rejects if the server process exits before connecting', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/exitBeforeConnectServer.js'),
			transport: lsclient.TransportKind.pipe,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('pipe exit before connect', 'Pipe Transport (exits before connecting)', serverOptions, clientOptions);
		// Same underlying bug as the socket transport case: start() would hang forever
		// instead of surfacing the server process exiting before it connected the pipe.
		await assert.rejects(async () => {
			await client.start();
		}, /Server process exited before the connection could be established/);
	}).timeout(5000);

	test('start() rejects if the executable server process exits before connecting', async () => {
		const serverOptions: lsclient.ServerOptions = {
			command: process.execPath,
			args: [path.join(__dirname, './servers/exitBeforeConnectServer.js')],
			// The tests run inside Electron, so process.execPath must be told to behave like node.
			options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
			transport: lsclient.TransportKind.pipe,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('pipe executable exit before connect', 'Pipe Transport (executable exits before connecting)', serverOptions, clientOptions);
		// Covers the Executable branch (the command + pipe path from #1586), which is separate from the NodeModule branch above.
		await assert.rejects(async () => {
			await client.start();
		}, /Server process exited before the connection could be established/);
	}).timeout(5000);
});

suite('Client integration', () => {

	let client!: lsclient.LanguageClient;
	let middleware: lsclient.Middleware;
	let uri!: vscode.Uri;
	let document!: vscode.TextDocument;
	let tokenSource!: vscode.CancellationTokenSource;
	const position: vscode.Position = new vscode.Position(1, 1);
	const range: vscode.Range = new vscode.Range(1, 1, 1, 2);
	const fsProvider = new MemoryFileSystemProvider();
	let contentProviderDisposable!: vscode.Disposable;
	let fsProviderDisposable!: vscode.Disposable;

	suiteSetup(async () => {
		fsProviderDisposable = vscode.workspace.registerFileSystemProvider(fsProvider.scheme, fsProvider);

		contentProviderDisposable = vscode.workspace.registerTextDocumentContentProvider('lsptests', {
			provideTextDocumentContent: (_uri: vscode.Uri) => {
				return [
					'REM @ECHO OFF',
					'cd c:\source',
					'REM This is the location of the files that you want to sort',
					'FOR %%f IN (*.doc *.txt) DO XCOPY c:\source\"%%f" c:\text /m /y',
					'REM This moves any files with a .doc or',
					'REM .txt extension from c:\source to c:\text',
					'REM %%f is a variable',
					'FOR %%f IN (*.jpg *.png *.bmp) DO XCOPY C:\source\"%%f" c:\images /m /y',
					'REM This moves any files with a .jpg, .png,',
					'REM or .bmp extension from c:\source to c:\images;;',
				].join('\n');
			}
		});

		uri = vscode.Uri.parse('lsptests://localhost/test.bat');
		document = await vscode.workspace.openTextDocument(uri);

		tokenSource = new vscode.CancellationTokenSource();

		const serverModule = path.join(__dirname, './servers/testServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};
		const documentSelector: lsclient.DocumentSelector = [{ scheme: 'lsptests', language: 'bat' }, { scheme: 'lsptests', language: 'plaintext' }];

		middleware = {};
		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector, synchronize: {}, initializationOptions: {}, middleware,
			workspaceFolder: { index: 0, name: 'test_folder', uri: vscode.Uri.parse(`${fsProvider.scheme}:///`) },
			diagnosticPullOptions: { onChange: true }
		};

		client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		client.registerProposedFeatures();
		await client.start();
	});

	suiteTeardown(async () => {
		fsProviderDisposable.dispose();
		contentProviderDisposable.dispose();
		await client.stop();
	});

	test('InitializeResult', () => {
		const expected = {
			capabilities: {
				textDocumentSync: 1,
				definitionProvider: true,
				hoverProvider: true,
				completionProvider: { resolveProvider: true, triggerCharacters: ['"', ':'] },
				signatureHelpProvider: {
					triggerCharacters: [':'],
					retriggerCharacters: [':']
				},
				referencesProvider: true,
				documentHighlightProvider: true,
				codeActionProvider: {
					resolveProvider: true
				},
				documentFormattingProvider: true,
				documentRangeFormattingProvider: {
					rangesSupport: true
				},
				documentOnTypeFormattingProvider: {
					firstTriggerCharacter: ':'
				},
				renameProvider: {
					prepareProvider: true
				},
				documentLinkProvider: {
					resolveProvider: true
				},
				documentSymbolProvider: true,
				colorProvider: true,
				declarationProvider: true,
				foldingRangeProvider: true,
				implementationProvider: true,
				selectionRangeProvider: true,
				inlineValueProvider: {},
				inlayHintProvider: {
					resolveProvider: true
				},
				typeDefinitionProvider: true,
				callHierarchyProvider: true,
				semanticTokensProvider: {
					legend: {
						tokenTypes: [],
						tokenModifiers: []
					},
					range: true,
					full: {
						delta: true
					}
				},
				inlineCompletionProvider: {},
				workspace: {
					fileOperations: {
						didCreate: { filters: [{ scheme: fsProvider.scheme, pattern: { glob: '**/created-static/**{/,/*.txt}' } }] },
						didRename: {
							filters: [
								{ scheme: fsProvider.scheme, pattern: { glob: '**/renamed-static/**/', matches: 'folder' } },
								{ scheme: fsProvider.scheme, pattern: { glob: '**/renamed-static/**/*.txt', matches: 'file' } },
								// Additionally, to ensure we detect file types correctly, subscribe to only files in
								// this folder.
								{ scheme: fsProvider.scheme, pattern: { glob: '**/only-files/**/*', matches: 'file' } },
							]
						},
						didDelete:
						{
							filters: [
								{ scheme: fsProvider.scheme, pattern: { glob: '**/deleted-static/**{/,/*.txt}' } },
								// Additionally, to ensure we detect file types correctly, subscribe to only files in
								// this folder.
								{ scheme: fsProvider.scheme, pattern: { glob: '**/only-files/**/*', matches: 'file' } },
							]
						},
						willCreate: { filters: [{ scheme: fsProvider.scheme, pattern: { glob: '**/created-static/**{/,/*.txt}' } }] },
						willRename: {
							filters: [
								{ scheme: fsProvider.scheme, pattern: { glob: '**/renamed-static/**/', matches: 'folder' } },
								{ scheme: fsProvider.scheme, pattern: { glob: '**/renamed-static/**/*.txt', matches: 'file' } }
							]
						},
						willDelete: { filters: [{ scheme: fsProvider.scheme, pattern: { glob: '**/deleted-static/**{/,/*.txt}' } }] },
					},
					textDocumentContent: {
						schemes: ['content-test']
					}
				},
				linkedEditingRangeProvider: true,
				diagnosticProvider: {
					identifier: 'da348dc5-c30a-4515-9d98-31ff3be38d14',
					interFileDependencies: true,
					workspaceDiagnostics: true
				},
				typeHierarchyProvider: true,
				workspaceSymbolProvider: {
					resolveProvider: true
				},
				notebookDocumentSync: {
					notebookSelector: [{
						notebook: { notebookType: 'jupyter-notebook' },
						cells: [{ language: 'python' }]
					}]
				}
			},
			customResults: {
				'hello': 'world'
			}
		};
		assert.deepEqual(client.initializeResult, expected);
	});

	test('Goto Definition', async () => {
		const provider = client.getFeature(lsclient.DefinitionRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideDefinition(document, position, tokenSource.token)) as vscode.Location;

		isInstanceOf(result, vscode.Location);
		uriEqual(result.uri, uri);
		rangeEqual(result.range, 0, 0, 0, 1);

		let middlewareCalled: boolean = false;
		middleware.provideDefinition = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideDefinition(document, position, tokenSource.token);
		middleware.provideDefinition = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Hover', async () => {
		const provider = client.getFeature(lsclient.HoverRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideHover(document, position, tokenSource.token);

		isInstanceOf(result, vscode.Hover);
		assert.strictEqual(result.contents.length, 1);
		assert.strictEqual((result.contents[0] as vscode.MarkdownString).value, 'foo');

		let middlewareCalled: boolean = false;
		middleware.provideHover = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideHover(document, position, tokenSource.token);
		middleware.provideHover = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Completion', async () => {
		const provider = client.getFeature(lsclient.CompletionRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideCompletionItems(document, position, tokenSource.token, { triggerKind: vscode.CompletionTriggerKind.Invoke, triggerCharacter: ':' })) as vscode.CompletionItem[];

		isArray(result, vscode.CompletionItem);
		const item = result[0];
		assert.strictEqual(item.label, 'item');
		assert.strictEqual(item.insertText, 'text');
		assert.strictEqual(item.detail, undefined);
		isDefined(provider.resolveCompletionItem);

		const resolved = await provider.resolveCompletionItem(item, tokenSource.token);
		isDefined(resolved);
		assert.strictEqual(resolved.detail, 'detail');

		let middlewareCalled: number = 0;
		middleware.provideCompletionItem = (document, position, context, token, next) => {
			middlewareCalled++;
			return next(document, position, context, token);
		};
		middleware.resolveCompletionItem = (item, token, next) => {
			middlewareCalled++;
			return next(item, token);
		};
		await provider.provideCompletionItems(document, position, tokenSource.token, { triggerKind: vscode.CompletionTriggerKind.Invoke, triggerCharacter: ':' });
		await provider.resolveCompletionItem(item, tokenSource.token);
		middleware.provideCompletionItem = undefined;
		middleware.resolveCompletionItem = undefined;
		assert.strictEqual(middlewareCalled, 2);
	});

	test('SignatureHelpRequest', async () => {
		const provider = client.getFeature(lsclient.SignatureHelpRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideSignatureHelp(document, position, tokenSource.token,
			{
				isRetrigger: false,
				triggerKind: lsclient.SignatureHelpTriggerKind.Invoked,
				triggerCharacter: ':',
				activeSignatureHelp: undefined
			}
		);

		isInstanceOf(result, vscode.SignatureHelp);
		assert.strictEqual(result.activeSignature, 1);
		assert.strictEqual(result.activeParameter, 1);
		isArray(result.signatures, vscode.SignatureInformation);

		const signature = result.signatures[0];
		assert.strictEqual(signature.label, 'label');
		assert.strictEqual(signature.documentation, 'doc');
		isArray(signature.parameters, vscode.ParameterInformation);

		const parameter = signature.parameters[0];
		assert.strictEqual(parameter.label, 'label');
		assert.strictEqual(parameter.documentation, 'doc');

		let middlewareCalled: boolean = false;
		middleware.provideSignatureHelp = (d, p, c, t, n) => {
			middlewareCalled = true;
			return n(d, p, c, t);
		};
		await provider.provideSignatureHelp(document, position, tokenSource.token,
			{
				isRetrigger: false,
				triggerKind: lsclient.SignatureHelpTriggerKind.Invoked,
				triggerCharacter: ':',
				activeSignatureHelp: undefined
			}
		);
		middleware.provideSignatureHelp = undefined;
		assert.ok(middlewareCalled);
	});

	test('References', async () => {
		const provider = client.getFeature(lsclient.ReferencesRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideReferences(document, position, {
			includeDeclaration: true
		}, tokenSource.token);

		isArray(result, vscode.Location, 2);
		for (let i = 0; i < result.length; i++) {
			const location: vscode.Location = result[i];
			rangeEqual(location.range, i, i, i, i);
			assert.strictEqual(location.uri.toString(), document.uri.toString());
		}

		let middlewareCalled: boolean = false;
		middleware.provideReferences = (d, p, c, t, n) => {
			middlewareCalled = true;
			return n(d, p, c, t);
		};
		await provider.provideReferences(document, position, {
			includeDeclaration: true
		}, tokenSource.token);
		middleware.provideReferences = undefined;
		assert.ok(middlewareCalled);
	});

	test('Document Highlight', async () => {
		const provider = client.getFeature(lsclient.DocumentHighlightRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentHighlights(document, position, tokenSource.token);

		isArray(result, vscode.DocumentHighlight, 1);

		const highlight = result[0];
		assert.strictEqual(highlight.kind, vscode.DocumentHighlightKind.Read);
		rangeEqual(highlight.range, 2, 2, 2, 2);

		let middlewareCalled: boolean = false;
		middleware.provideDocumentHighlights = (d, p, t, n) => {
			middlewareCalled = true;
			return n(d, p, t);
		};
		await provider.provideDocumentHighlights(document, position, tokenSource.token);
		middleware.provideDocumentHighlights = undefined;
		assert.ok(middlewareCalled);
	});

	test('Code Actions', async () => {
		const provider = client.getFeature(lsclient.CodeActionRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideCodeActions(document, range, {
			diagnostics: [],
			triggerKind: vscode.CodeActionTriggerKind.Invoke,
			only: undefined
		}, tokenSource.token)) as vscode.CodeAction[];

		isArray(result, vscode.CodeAction);
		const action = result[0];
		assert.strictEqual(action.title, 'title');
		assert.strictEqual(action.command?.title, 'title');
		assert.strictEqual(action.command?.command, 'id');

		const resolved = (await provider.resolveCodeAction!(result[0], tokenSource.token));
		assert.strictEqual(resolved?.title, 'resolved');

		let middlewareCalled: boolean = false;
		middleware.provideCodeActions = (d, r, c, t, n) => {
			middlewareCalled = true;
			return n(d, r, c, t);
		};

		await provider.provideCodeActions(document, range, { diagnostics: [], triggerKind: vscode.CodeActionTriggerKind.Invoke, only: undefined }, tokenSource.token);
		middleware.provideCodeActions = undefined;
		assert.ok(middlewareCalled);

		middlewareCalled = false;
		middleware.resolveCodeAction = (c, t, n) => {
			middlewareCalled = true;
			return n(c, t);
		};
		await provider.resolveCodeAction!(result[0], tokenSource.token);
		middleware.resolveCodeAction = undefined;
		assert.ok(middlewareCalled);
	});

	test('Progress', async () => {
		const progressToken = 'TEST-PROGRESS-TOKEN';
		const middlewareEvents: Array<lsclient.WorkDoneProgressBegin | lsclient.WorkDoneProgressReport | lsclient.WorkDoneProgressEnd> = [];
		let currentProgressResolver: (value: unknown) => void | undefined;

		// Set up middleware that calls the current resolve function when it gets its 'end' progress event.
		middleware.handleWorkDoneProgress = (token: lsclient.ProgressToken, params, next) => {
			if (token === progressToken) {
				middlewareEvents.push(params);
				if (params.kind === 'end') {
					setImmediate(currentProgressResolver);
				}
			}
			return next(token, params);
		};

		// Trigger multiple sample progress events.
		for (let i = 0; i < 2; i++) {
			await new Promise<unknown>((resolve) => {
				currentProgressResolver = resolve;
				void client.sendRequest(
					new lsclient.ProtocolRequestType<any, null, never, any, any>('testing/sendSampleProgress'),
					{},
					tokenSource.token,
				);
			});
		}

		middleware.handleWorkDoneProgress = undefined;

		// Ensure all events were handled.
		assert.deepStrictEqual(
			middlewareEvents.map((p) => p.kind),
			['begin', 'report', 'end', 'begin', 'report', 'end'],
		);
	});

	test('Progress percentage is an integer', async () => {
		const progressToken = 'TEST-PROGRESS-PERCENTAGE';
		const percentages: Array<number | undefined> = [];
		let currentProgressResolver: (value: unknown) => void | undefined;

		// Set up middleware that calls the current resolve function when it gets its 'end' progress event.
		middleware.handleWorkDoneProgress = (token: lsclient.ProgressToken, params: lsclient.WorkDoneProgressBegin | lsclient.WorkDoneProgressReport | lsclient.WorkDoneProgressEnd, next) => {
			if (token === progressToken) {
				const percentage = params.kind === 'report' || params.kind === 'begin' ? params.percentage : undefined;
				percentages.push(percentage);

				if (params.kind === 'end') {
					setImmediate(currentProgressResolver);
				}
			}
			return next(token, params);
		};

		// Trigger a progress event.
		await new Promise<unknown>((resolve) => {
			currentProgressResolver = resolve;
			void client.sendRequest(
				new lsclient.ProtocolRequestType<any, null, never, any, any>('testing/sendPercentageProgress'),
				{},
				tokenSource.token,
			);
		});

		middleware.handleWorkDoneProgress = undefined;

		// Ensure percentages are rounded according to the spec
		assert.deepStrictEqual(percentages, [0, 50, undefined]);
	});

	test('Document Formatting', async () => {
		const provider = client.getFeature(lsclient.DocumentFormattingRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentFormattingEdits(document, { tabSize: 4, insertSpaces: false }, tokenSource.token);

		isArray(result, vscode.TextEdit);
		const edit = result[0];
		assert.strictEqual(edit.newText, 'insert');
		rangeEqual(edit.range, 0, 0, 0, 0);

		let middlewareCalled: boolean = true;
		middleware.provideDocumentFormattingEdits = (d, c, t, n) => {
			middlewareCalled = true;
			return n(d, c, t);
		};
		await provider.provideDocumentFormattingEdits(document, { tabSize: 4, insertSpaces: false }, tokenSource.token);
		middleware.provideDocumentFormattingEdits = undefined;
		assert.ok(middlewareCalled);
	});

	test('Document Formatting passes through additional formatting options', async () => {
		const provider = client.getFeature(lsclient.DocumentFormattingRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentFormattingEdits(document, {
			tabSize: 4,
			insertSpaces: false,
			trimTrailingWhitespace: true,
			customSetting: 'customValue'
		}, tokenSource.token);
		isArray(result, vscode.TextEdit);
		const params = await client.sendRequest(
			new lsclient.ProtocolRequestType<any, any, never, any, any>('testing/lastFormattingRequest'),
			{},
			tokenSource.token
		);
		assert.deepStrictEqual(params, {
			textDocument: { uri: document.uri.toString() },
			options: {
				tabSize: 4,
				insertSpaces: false,
				trimTrailingWhitespace: true,
				customSetting: 'customValue'
			}
		});
	});

	test('Document Range Formatting', async () => {
		const provider = client.getFeature(lsclient.DocumentRangeFormattingRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentRangeFormattingEdits(document, range, { tabSize: 4, insertSpaces: false }, tokenSource.token);

		isArray(result, vscode.TextEdit);
		const edit = result[0];
		assert.strictEqual(edit.newText, '');
		rangeEqual(edit.range, 1, 1, 1, 2);

		let middlewareCalled: boolean = true;
		middleware.provideDocumentRangeFormattingEdits = (d, r, c, t, n) => {
			middlewareCalled = true;
			return n(d, r, c, t);
		};
		await provider.provideDocumentRangeFormattingEdits(document, range, { tabSize: 4, insertSpaces: false }, tokenSource.token);
		middleware.provideDocumentFormattingEdits = undefined;
		assert.ok(middlewareCalled);
	});

	test('Document on Type Formatting', async () => {
		const provider = client.getFeature(lsclient.DocumentOnTypeFormattingRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideOnTypeFormattingEdits(document, position, 'a', { tabSize: 4, insertSpaces: false }, tokenSource.token);

		isArray(result, vscode.TextEdit);
		const edit = result[0];
		assert.strictEqual(edit.newText, 'replace');
		rangeEqual(edit.range, 2, 2, 2, 3);

		let middlewareCalled: boolean = true;
		middleware.provideOnTypeFormattingEdits = (d, p, s, c, t, n) => {
			middlewareCalled = true;
			return n(d, p, s, c, t);
		};
		await provider.provideOnTypeFormattingEdits(document, position, 'a', { tabSize: 4, insertSpaces: false }, tokenSource.token);
		middleware.provideDocumentFormattingEdits = undefined;
		assert.ok(middlewareCalled);
	});

	test('validateWorkspaceEdit checks document versions without reading individual edits', () => {
		const edits: proto.TextEdit[] = [];
		Object.defineProperty(edits, 0, { get: () => assert.fail('Unexpected edit access during version check') });
		const textDocument = { uri: document.uri.toString(), version: document.version };
		const workspaceEdit = { documentChanges: [{ textDocument, edits }] };
		assert.strictEqual(client.validateWorkspaceEdit(workspaceEdit), true);
		textDocument.version++;
		assert.strictEqual(client.validateWorkspaceEdit(workspaceEdit), false);
	});

	test('validateWorkspaceEdit ignores extra document versions on file operations', () => {
		const stale = { textDocument: { uri: document.uri.toString(), version: document.version + 1 }, edits: [] };
		const file = 'file:///a';
		for (const operation of [proto.CreateFile.create(file), proto.RenameFile.create(file, 'file:///b'), proto.DeleteFile.create(file)]) {
			assert.strictEqual(client.validateWorkspaceEdit({ documentChanges: [{ ...operation, ...stale }] }), true);
		}
		for (const kind of [0, 'text']) {
			const textEdit = { ...stale, kind };
			assert.strictEqual(client.validateWorkspaceEdit({ documentChanges: [textEdit] }), false);
		}
	});

	test('Rename', async () => {
		const provider = client.getFeature(lsclient.RenameRequest.method).getProvider(document);
		isDefined(provider);
		isDefined(provider.prepareRename);
		const prepareResult = await provider.prepareRename(document, position, tokenSource.token) as vscode.Range;

		isInstanceOf(prepareResult, vscode.Range);
		rangeEqual(prepareResult, 1, 1, 1, 2);

		const renameResult = await provider.provideRenameEdits(document, position, 'newName', tokenSource.token);
		isInstanceOf(renameResult, vscode.WorkspaceEdit);

		let middlewareCalled: number = 0;
		middleware.prepareRename = (d, p, t, n) => {
			middlewareCalled++;
			return n(d, p, t);
		};
		await provider.prepareRename(document, position, tokenSource.token);
		middleware.prepareRename = undefined;
		middleware.provideRenameEdits = (d, p, w, t, n) => {
			middlewareCalled++;
			return n(d, p, w, t);
		};
		await provider.provideRenameEdits(document, position, 'newName', tokenSource.token);
		middleware.provideRenameEdits = undefined;
		assert.strictEqual(middlewareCalled, 2);
	});

	test('Rename failed', async () => {
		const provider = client.getFeature(lsclient.RenameRequest.method).getProvider(document);
		isDefined(provider);

		try {
			const renameResult = await provider.provideRenameEdits(document, new vscode.Position(3333, 3333), 'newName', tokenSource.token);
			assert.fail(`Expected rename to fail, but got result: ${JSON.stringify(renameResult)}`);
		} catch (error) {
			assert.ok(error instanceof Error);
		}
	});

	test('Document Link', async () => {
		const provider = client.getFeature(lsclient.DocumentLinkRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentLinks(document, tokenSource.token);

		isArray(result, vscode.DocumentLink);
		const documentLink = result[0];
		rangeEqual(documentLink.range, 1, 1, 1, 2);

		let middlewareCalled: number = 0;
		middleware.provideDocumentLinks = (d, t, n) => {
			middlewareCalled++;
			return n(d, t);
		};
		await provider.provideDocumentLinks(document, tokenSource.token);
		middleware.provideDocumentLinks = undefined;

		isDefined(provider.resolveDocumentLink);
		const resolved = await provider.resolveDocumentLink(documentLink, tokenSource.token);
		isInstanceOf(resolved, vscode.DocumentLink);
		isDefined(resolved.target);
		assert.strictEqual(resolved.target.toString(), vscode.Uri.file('/target.txt').toString());

		middleware.resolveDocumentLink = (i, t, n) => {
			middlewareCalled++;
			return n(i, t);
		};
		await provider.resolveDocumentLink(documentLink, tokenSource.token);
		middleware.resolveDocumentLink = undefined;
		assert.strictEqual(middlewareCalled, 2);
	});

	test('Document Symbol', async () => {
		const provider = client.getFeature(lsclient.DocumentSymbolRequest.method).getProvider(document);
		isDefined(provider);
		const result = await provider.provideDocumentSymbols(document, tokenSource.token);
		const item = result ? result[0] : undefined;
		isDefined(item);
		const documentSymbol: vscode.DocumentSymbol = item as vscode.DocumentSymbol;
		isInstanceOf(documentSymbol, vscode.DocumentSymbol);

		assert.equal(documentSymbol.name, 'name');
		rangeEqual(documentSymbol.range, 1, 1, 3, 1);
		rangeEqual(documentSymbol.selectionRange, 2, 1, 2, 3);

		let middlewareCalled: boolean = false;
		middleware.provideDocumentSymbols = (d, t, n) => {
			middlewareCalled = true;
			return n(d, t);
		};
		await provider.provideDocumentSymbols(document, tokenSource.token);
		middleware.provideDocumentSymbols = undefined;
		assert.ok(middlewareCalled);
	});

	test('Document Color', async () => {
		const provider = client.getFeature(lsclient.DocumentColorRequest.method).getProvider(document);
		isDefined(provider);
		const colors = await provider.provideDocumentColors(document, tokenSource.token);

		isArray(colors, vscode.ColorInformation);
		const color = colors[0];

		rangeEqual(color.range, 1, 1, 1, 2);
		colorEqual(color.color, 1, 2, 3, 4);

		let middlewareCalled: number = 0;
		middleware.provideDocumentColors = (d, t, n) => {
			middlewareCalled++;
			return n(d, t);
		};
		await provider.provideDocumentColors(document, tokenSource.token);
		middleware.provideDocumentColors = undefined;

		const presentations = await provider.provideColorPresentations(color.color, { document, range }, tokenSource.token);

		isArray(presentations, vscode.ColorPresentation);
		const presentation = presentations[0];
		assert.strictEqual(presentation.label, 'label');

		middleware.provideColorPresentations = (c, x, t, n) => {
			middlewareCalled++;
			return n(c, x, t);
		};
		await provider.provideColorPresentations(color.color, { document, range }, tokenSource.token);
		middleware.provideColorPresentations = undefined;
		assert.strictEqual(middlewareCalled, 2);
	});

	test('Goto Declaration', async () => {
		const provider = client.getFeature(lsclient.DeclarationRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideDeclaration(document, position, tokenSource.token)) as vscode.Location;

		isInstanceOf(result, vscode.Location);
		uriEqual(result.uri, uri);
		rangeEqual(result.range, 1, 1, 1, 2);

		let middlewareCalled: boolean = false;
		middleware.provideDeclaration = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideDeclaration(document, position, tokenSource.token);
		middleware.provideDeclaration = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Folding Ranges', async () => {
		const providerData = client.getFeature(lsclient.FoldingRangeRequest.method).getProvider(document);
		isDefined(providerData);
		const provider = providerData.provider;
		const result = (await provider.provideFoldingRanges(document, {}, tokenSource.token));

		isArray(result, vscode.FoldingRange, 1);
		const range = result[0];
		assert.strictEqual(range.start, 1);
		assert.strictEqual(range.end, 2);

		let middlewareCalled: boolean = true;
		middleware.provideFoldingRanges = (d, c, t, n) => {
			middlewareCalled = true;
			return n(d, c, t);
		};
		await provider.provideFoldingRanges(document, {}, tokenSource.token);
		middleware.provideFoldingRanges = undefined;
		assert.ok(middlewareCalled);
	});

	test('Goto Implementation', async () => {
		const provider = client.getFeature(lsclient.ImplementationRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideImplementation(document, position, tokenSource.token)) as vscode.Location;

		isInstanceOf(result, vscode.Location);
		uriEqual(result.uri, uri);
		rangeEqual(result.range, 2, 2, 3, 3);

		let middlewareCalled: boolean = false;
		middleware.provideImplementation = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideImplementation(document, position, tokenSource.token);
		middleware.provideImplementation = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Selection Range', async () => {
		const provider = client.getFeature(lsclient.SelectionRangeRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideSelectionRanges(document, [position], tokenSource.token));

		isArray(result, vscode.SelectionRange, 1);
		const range = result[0];
		rangeEqual(range.range, 1, 2, 3, 4);
		let middlewareCalled: boolean = false;
		middleware.provideSelectionRanges = (d, p, t, n) => {
			middlewareCalled = true;
			return n(d, p, t);
		};
		await provider.provideSelectionRanges(document, [position], tokenSource.token);
		middleware.provideSelectionRanges = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Type Definition', async () => {
		const provider = client.getFeature(lsclient.TypeDefinitionRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideTypeDefinition(document, position, tokenSource.token)) as vscode.Location;

		isInstanceOf(result, vscode.Location);
		uriEqual(result.uri, uri);
		rangeEqual(result.range, 2, 2, 3, 3);

		let middlewareCalled: boolean = false;
		middleware.provideTypeDefinition = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideTypeDefinition(document, position, tokenSource.token);
		middleware.provideTypeDefinition = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Call Hierarchy', async () => {
		const provider = client.getFeature(lsclient.CallHierarchyPrepareRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.prepareCallHierarchy(document, position, tokenSource.token)) as vscode.CallHierarchyItem[];

		isArray(result, vscode.CallHierarchyItem, 1);
		const item = result[0];

		let middlewareCalled: boolean = false;
		middleware.prepareCallHierarchy = (d, p, t, n) => {
			middlewareCalled = true;
			return n(d, p, t);
		};
		await provider.prepareCallHierarchy(document, position, tokenSource.token);
		middleware.prepareCallHierarchy = undefined;
		assert.strictEqual(middlewareCalled, true);

		const incoming = (await provider.provideCallHierarchyIncomingCalls(item, tokenSource.token)) as vscode.CallHierarchyIncomingCall[];
		isArray(incoming, vscode.CallHierarchyIncomingCall, 1);
		middlewareCalled = false;
		middleware.provideCallHierarchyIncomingCalls = (i, t, n) => {
			middlewareCalled = true;
			return n(i, t);
		};
		await provider.provideCallHierarchyIncomingCalls(item, tokenSource.token);
		middleware.provideCallHierarchyIncomingCalls = undefined;
		assert.strictEqual(middlewareCalled, true);

		const outgoing = (await provider.provideCallHierarchyOutgoingCalls(item, tokenSource.token)) as vscode.CallHierarchyOutgoingCall[];
		isArray(outgoing, vscode.CallHierarchyOutgoingCall, 1);
		middlewareCalled = false;
		middleware.provideCallHierarchyOutgoingCalls = (i, t, n) => {
			middlewareCalled = true;
			return n(i, t);
		};
		await provider.provideCallHierarchyOutgoingCalls(item, tokenSource.token);
		middleware.provideCallHierarchyOutgoingCalls = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	suite('File Operations', () => {
		test('Reject empty and comment glob patterns', () => {
			const feature = client.getFeature(lsclient.DidCreateFilesNotification.method);
			isDefined(feature);

			for (const glob of ['', '#comment']) {
				assert.throws(() => feature.register({
					id: 'invalid-glob-pattern',
					registerOptions: { filters: [{ pattern: { glob } }] }
				}), { message: `Invalid pattern ${glob}!` });
			}
		});

		const referenceFileUri = vscode.Uri.parse('/dummy-edit');
		function ensureReferenceEdit(edits: vscode.WorkspaceEdit, type: string, expectedLines: string[]) {
			// Ensure the edits are as expected.
			assert.strictEqual(edits.size, 1);
			assert.strictEqual(edits.has(referenceFileUri), true);
			const edit = edits.get(referenceFileUri);
			assert.strictEqual(edit.length, 1);
			assert.strictEqual(edit[0].newText.trim(), `${type}:\n${expectedLines.join('\n')}`.trim());
		}

		async function ensureNotificationReceived(type: string, params: any) {
			const result = await client.sendRequest(
				new lsclient.ProtocolRequestType<any, any, never, any, any>('testing/lastFileOperationRequest'),
				{},
				tokenSource.token,
			);
			assert.deepStrictEqual(result, {
				type,
				params
			});
		}

		const toWorkspaceUri = (relative: string) => vscode.Uri.parse(`${fsProvider.scheme}:///${relative}`);

		const createFiles = [
			'my/file.txt',
			'my/file.js',
			'my/folder/',
			// Static registration for tests is [operation]-static and *.txt
			'my/created-static/file.txt',
			'my/created-static/file.js',
			'my/created-static/folder/',
			// Dynamic registration for tests is [operation]-dynamic and *.js
			'my/created-dynamic/file.txt',
			'my/created-dynamic/file.js',
			'my/created-dynamic/folder/',
		].map(toWorkspaceUri);

		const renameFiles = [
			['my/file.txt', 'my-new/file.txt'],
			['my/file.js', 'my-new/file.js'],
			['my/folder/', 'my-new/folder/'],
			// Static registration for tests is [operation]-static and *.txt
			['my/renamed-static/file.txt', 'my-new/renamed-static/file.txt'],
			['my/renamed-static/file.js', 'my-new/renamed-static/file.js'],
			['my/renamed-static/folder/', 'my-new/renamed-static/folder/'],
			// Dynamic registration for tests is [operation]-dynamic and *.js
			['my/renamed-dynamic/file.txt', 'my-new/renamed-dynamic/file.txt'],
			['my/renamed-dynamic/file.js', 'my-new/renamed-dynamic/file.js'],
			['my/renamed-dynamic/folder/', 'my-new/renamed-dynamic/folder/'],
			// Special folder that's in something we only watch for files.
			['my/only-files/folder/', 'my-new/only-files/folder/'],
		].map(([o, n]) => ({ oldUri: toWorkspaceUri(o), newUri: toWorkspaceUri(n) }));

		const deleteFiles = [
			'my/file.txt',
			'my/file.js',
			'my/folder/',
			'my/folder.js/',
			// Static registration for tests is [operation]-static and *.txt
			'my/deleted-static/file.txt',
			'my/deleted-static/file.js',
			'my/deleted-static/folder/',
			// Dynamic registration for tests is [operation]-dynamic and *.js
			'my/deleted-dynamic/file.txt',
			'my/deleted-dynamic/file.js',
			'my/deleted-dynamic/folder/',
			// Special folder that's in something we only watch for files.
			'my/only-files/folder/',
		].map(toWorkspaceUri);

		test('Will Create Files', async () => {
			const feature = client.getFeature(lsclient.WillCreateFilesRequest.method);
			isDefined(feature);

			// eslint-disable-next-line no-async-promise-executor
			const sendCreateRequest = () => new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				await feature.send({ files: createFiles, waitUntil: resolve, token: tokenSource.token });
				// If feature.send didn't call waitUntil synchronously then something went wrong.
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});

			// Send the event and ensure the server responds with an edit referencing the
			// correct files.
			let edits = await sendCreateRequest();
			ensureReferenceEdit(
				edits,
				'WILL CREATE',
				[
					toWorkspaceUri('my/created-static/file.txt').toString(),
					toWorkspaceUri('my/created-static/folder/').toString(),
					toWorkspaceUri('my/created-dynamic/file.js').toString(),
					toWorkspaceUri('my/created-dynamic/folder/').toString(),
				],
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.willCreateFiles = (event, next) => next({
				...event,
				files: event.files.filter((f) => !f.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			edits = await sendCreateRequest();
			ensureReferenceEdit(
				edits,
				'WILL CREATE',
				[
					toWorkspaceUri('my/created-static/file.txt').toString(),
					toWorkspaceUri('my/created-dynamic/file.js').toString(),
				],
			);

			middleware.workspace.willCreateFiles = undefined;
		});

		test('Did Create Files', async () => {
			const feature = client.getFeature(lsclient.DidCreateFilesNotification.method);
			isDefined(feature);

			// Send the event and ensure the server reports the notification was sent.
			await feature.send({ files: createFiles });
			await ensureNotificationReceived(
				'create',
				{
					files: [
						{ uri: toWorkspaceUri('my/created-static/file.txt').toString() },
						{ uri: toWorkspaceUri('my/created-static/folder/').toString() },
						{ uri: toWorkspaceUri('my/created-dynamic/file.js').toString() },
						{ uri: toWorkspaceUri('my/created-dynamic/folder/').toString() },
					],
				},
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.didCreateFiles = (event, next) => next({
				files: event.files.filter((f) => !f.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			await feature.send({ files: createFiles });
			await ensureNotificationReceived(
				'create',
				{
					files: [
						{ uri: toWorkspaceUri('my/created-static/file.txt').toString() },
						{ uri: toWorkspaceUri('my/created-dynamic/file.js').toString() },
					],
				},
			);

			middleware.workspace.didCreateFiles = undefined;
		});

		test('Will Rename Files', async () => {
			const feature = client.getFeature(lsclient.WillRenameFilesRequest.method);
			isDefined(feature);

			// eslint-disable-next-line no-async-promise-executor
			const sendRenameRequest = () => new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				await feature.send({ files: renameFiles, waitUntil: resolve, token: tokenSource.token });
				// If feature.send didn't call waitUntil synchronously then something went wrong.
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});

			// Send the event and ensure the server responds with an edit referencing the
			// correct files.
			let edits = await sendRenameRequest();
			ensureReferenceEdit(
				edits,
				'WILL RENAME',
				[
					`${toWorkspaceUri('my/renamed-static/file.txt')} -> ${toWorkspaceUri('my-new/renamed-static/file.txt')}`,
					`${toWorkspaceUri('my/renamed-static/folder/')} -> ${toWorkspaceUri('my-new/renamed-static/folder/')}`,
					`${toWorkspaceUri('my/renamed-dynamic/file.js')} -> ${toWorkspaceUri('my-new/renamed-dynamic/file.js')}`,
					`${toWorkspaceUri('my/renamed-dynamic/folder/')} -> ${toWorkspaceUri('my-new/renamed-dynamic/folder/')}`,
				],
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.willRenameFiles = (event, next) => next({
				...event,
				files: event.files.filter((f) => !f.oldUri.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			edits = await sendRenameRequest();
			ensureReferenceEdit(
				edits,
				'WILL RENAME',
				[
					`${toWorkspaceUri('my/renamed-static/file.txt')} -> ${toWorkspaceUri('my-new/renamed-static/file.txt')}`,
					`${toWorkspaceUri('my/renamed-dynamic/file.js')} -> ${toWorkspaceUri('my-new/renamed-dynamic/file.js')}`,
				],
			);

			middleware.workspace.willRenameFiles = undefined;
		});

		test('Did Rename Files', async () => {
			const feature = client.getFeature(lsclient.DidRenameFilesNotification.method);
			isDefined(feature);

			// DidRename relies on WillRename firing first and the items existing on disk in their correct locations
			// so that the type of the items can be checked and stashed before they're actually renamed.
			await createTestItems(renameFiles.map((f) => f.oldUri));
			// eslint-disable-next-line no-async-promise-executor
			await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				const featureWithWillRename = feature as any as { willRename(e: vscode.FileWillRenameEvent): void };
				featureWithWillRename.willRename({ files: renameFiles, waitUntil: resolve, token: tokenSource.token });
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});
			// Ensure they don't exist on disk when DidRename fires. In reality they would be
			// renamed away, but deleting them is good enough for the test, the requirement is
			// just that they don't exist in the old locations to verify the types were stashed
			// during WillRename.
			await deleteTestItems(renameFiles.map((f) => f.oldUri));

			// Send the event and ensure the server reports the notification was sent.
			await feature.send({ files: renameFiles });
			await ensureNotificationReceived(
				'rename',
				{
					files: [
						{ oldUri: toWorkspaceUri('my/renamed-static/file.txt').toString(), newUri: toWorkspaceUri('my-new/renamed-static/file.txt').toString() },
						{ oldUri: toWorkspaceUri('my/renamed-static/folder/').toString(), newUri: toWorkspaceUri('my-new/renamed-static/folder/').toString() },
						{ oldUri: toWorkspaceUri('my/renamed-dynamic/file.js').toString(), newUri: toWorkspaceUri('my-new/renamed-dynamic/file.js').toString() },
						{ oldUri: toWorkspaceUri('my/renamed-dynamic/folder/').toString(), newUri: toWorkspaceUri('my-new/renamed-dynamic/folder/').toString() },
					],
				},
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.didRenameFiles = (event, next) => next({
				files: event.files.filter((f) => !f.oldUri.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			await feature.send({ files: renameFiles });
			await ensureNotificationReceived(
				'rename',
				{
					files: [
						{ oldUri: toWorkspaceUri('my/renamed-static/file.txt').toString(), newUri: toWorkspaceUri('my-new/renamed-static/file.txt').toString() },
						{ oldUri: toWorkspaceUri('my/renamed-dynamic/file.js').toString(), newUri: toWorkspaceUri('my-new/renamed-dynamic/file.js').toString() },
					],
				},
			);

			middleware.workspace.didRenameFiles = undefined;
		});

		test('Will Delete Files', async () => {
			const feature = client.getFeature(lsclient.WillDeleteFilesRequest.method);
			isDefined(feature);

			// eslint-disable-next-line no-async-promise-executor
			const sendDeleteRequest = () => new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				await feature.send({ files: deleteFiles, waitUntil: resolve, token: tokenSource.token });
				// If feature.send didn't call waitUntil synchronously then something went wrong.
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});

			// Send the event and ensure the server responds with an edit referencing the
			// correct files.
			let edits = await sendDeleteRequest();
			ensureReferenceEdit(
				edits,
				'WILL DELETE',
				[
					toWorkspaceUri('my/deleted-static/file.txt').toString(),
					toWorkspaceUri('my/deleted-static/folder/').toString(),
					toWorkspaceUri('my/deleted-dynamic/file.js').toString(),
					toWorkspaceUri('my/deleted-dynamic/folder/').toString(),
				],
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.willDeleteFiles = (event, next) => next({
				...event,
				files: event.files.filter((f) => !f.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			edits = await sendDeleteRequest();
			ensureReferenceEdit(
				edits,
				'WILL DELETE',
				[
					toWorkspaceUri('my/deleted-static/file.txt').toString(),
					toWorkspaceUri('my/deleted-dynamic/file.js').toString(),
				],
			);

			middleware.workspace.willDeleteFiles = undefined;
		});

		test('Did Delete Files', async () => {
			const feature = client.getFeature(lsclient.DidDeleteFilesNotification.method);
			isDefined(feature);

			// DidDelete relies on WillDelete firing first and the items actually existing on disk
			// so that the type of the items can be checked and stashed before they're actually deleted.
			await createTestItems(deleteFiles);
			// eslint-disable-next-line no-async-promise-executor
			await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				const featureWithWillDelete = feature as any as { willDelete(e: vscode.FileWillDeleteEvent): void };
				featureWithWillDelete.willDelete({ files: deleteFiles, waitUntil: resolve, token: tokenSource.token });
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});
			await deleteTestItems(deleteFiles);

			// Send the event and ensure the server reports the notification was sent.
			await feature.send({ files: deleteFiles });
			await ensureNotificationReceived(
				'delete',
				{
					files: [
						{ uri: toWorkspaceUri('my/deleted-static/file.txt').toString() },
						{ uri: toWorkspaceUri('my/deleted-static/folder/').toString() },
						{ uri: toWorkspaceUri('my/deleted-dynamic/file.js').toString() },
						{ uri: toWorkspaceUri('my/deleted-dynamic/folder/').toString() },
					],
				},
			);

			// Add middleware that strips out any folders.
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.didDeleteFiles = (event, next) => next({
				files: event.files.filter((f) => !f.path.endsWith('/')),
			});

			// Ensure we get the same results minus the folders that the middleware removed.
			await feature.send({ files: deleteFiles });
			await ensureNotificationReceived(
				'delete',
				{
					files: [
						{ uri: toWorkspaceUri('my/deleted-static/file.txt').toString() },
						{ uri: toWorkspaceUri('my/deleted-dynamic/file.js').toString() },
					],
				},
			);

			middleware.workspace.didDeleteFiles = undefined;
		});

		test('Did Rename Files with a folder URI without a trailing slash', async () => {
			const feature = client.getFeature(lsclient.DidRenameFilesNotification.method);
			isDefined(feature);

			// VS Code reports folders without a trailing slash. They only match the `**/renamed-static/**/`
			// folder glob if the folder type stashed during WillRename is used after the folder is gone.
			const files = [{ oldUri: toWorkspaceUri('my/renamed-static/folder-without-slash'), newUri: toWorkspaceUri('my-new/renamed-static/folder-without-slash') }];
			await fsProvider.createDirectory(files[0].oldUri);
			// eslint-disable-next-line no-async-promise-executor
			await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
				const featureWithWillRename = feature as any as { willRename(e: vscode.FileWillRenameEvent): void };
				featureWithWillRename.willRename({ files, waitUntil: resolve, token: tokenSource.token });
				reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
			});
			await deleteTestItems(files.map((f) => f.oldUri));

			await feature.send({ files });
			await ensureNotificationReceived(
				'rename',
				{
					files: [
						{ oldUri: toWorkspaceUri('my/renamed-static/folder-without-slash').toString(), newUri: toWorkspaceUri('my-new/renamed-static/folder-without-slash').toString() },
					],
				},
			);
		});

		test('Will Rename Files does not cache the file type of an unrelated path', async () => {
			const feature = client.getFeature(lsclient.DidRenameFilesNotification.method);
			isDefined(feature);

			// The cache is only cleared when a matching DidRename is sent, so unrelated paths must not be stashed.
			const featureWithCache = feature as any as { willRename(e: vscode.FileWillRenameEvent): void; _fsPathFileTypes: Map<string, vscode.FileType> };
			const cacheSize = featureWithCache._fsPathFileTypes.size;
			const files = [{ oldUri: toWorkspaceUri('my/unrelated/file.txt'), newUri: toWorkspaceUri('my-new/unrelated/file.txt') }];
			await createTestItems(files.map((f) => f.oldUri));
			try {
				// eslint-disable-next-line no-async-promise-executor
				await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
					featureWithCache.willRename({ files, waitUntil: resolve, token: tokenSource.token });
					reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
				});
				assert.strictEqual(featureWithCache._fsPathFileTypes.size, cacheSize);
			} finally {
				await deleteTestItems(files.map((f) => f.oldUri));
			}
		});

		test('Did Rename Files of a folder after a filtered-out file at the same path', async () => {
			const feature = client.getFeature(lsclient.DidRenameFilesNotification.method);
			isDefined(feature);

			// As a file, this path matches the `**/renamed-static/**/` folder glob once `/` is appended but is filtered out.
			// The cached type must not outlive that did event and hide the later rename of a folder at the same path.
			const featureWithWillRename = feature as any as { willRename(e: vscode.FileWillRenameEvent): void };
			const files = [{ oldUri: toWorkspaceUri('my/renamed-static/entry'), newUri: toWorkspaceUri('my-new/renamed-static/entry') }];
			const rename = async () => {
				// eslint-disable-next-line no-async-promise-executor
				await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
					featureWithWillRename.willRename({ files, waitUntil: resolve, token: tokenSource.token });
					reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
				});
				await deleteTestItems(files.map((f) => f.oldUri));
				await feature.send({ files });
			};

			await createTestItems(files.map((f) => f.oldUri));
			await rename();
			await fsProvider.createDirectory(files[0].oldUri);
			await rename();
			await ensureNotificationReceived(
				'rename',
				{
					files: [
						{ oldUri: toWorkspaceUri('my/renamed-static/entry').toString(), newUri: toWorkspaceUri('my-new/renamed-static/entry').toString() },
					],
				},
			);
		});

		test('Did Rename Files of a folder renamed while the middleware of an earlier rename is pending', async () => {
			const feature = client.getFeature(lsclient.DidRenameFilesNotification.method);
			isDefined(feature);

			// Finishing rename A must not clear the type that rename B cached during WillRename, after its folder is gone.
			const featureWithWillRename = feature as any as { willRename(e: vscode.FileWillRenameEvent): void };
			const willRename = async (files: { oldUri: vscode.Uri; newUri: vscode.Uri }[]) => {
				await fsProvider.createDirectory(files[0].oldUri);
				// eslint-disable-next-line no-async-promise-executor
				await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
					featureWithWillRename.willRename({ files, waitUntil: resolve, token: tokenSource.token });
					reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
				});
				await deleteTestItems(files.map((f) => f.oldUri));
			};
			const filesA = [{ oldUri: toWorkspaceUri('my/renamed-static/overlap-a'), newUri: toWorkspaceUri('my-new/renamed-static/overlap-a') }];
			const filesB = [{ oldUri: toWorkspaceUri('my/renamed-static/overlap-b'), newUri: toWorkspaceUri('my-new/renamed-static/overlap-b') }];

			let middlewareEntered!: () => void;
			const entered = new Promise<void>((resolve) => middlewareEntered = resolve);
			let releaseMiddleware!: () => void;
			const released = new Promise<void>((resolve) => releaseMiddleware = resolve);
			middleware.workspace = middleware.workspace || {};
			middleware.workspace.didRenameFiles = async (event, next) => {
				middlewareEntered();
				await released;
				return next(event);
			};
			try {
				await willRename(filesA);
				const sendA = feature.send({ files: filesA });
				await entered;
				await willRename(filesB);
				releaseMiddleware();
				await sendA;

				await feature.send({ files: filesB });
				await ensureNotificationReceived(
					'rename',
					{
						files: [
							{ oldUri: toWorkspaceUri('my/renamed-static/overlap-b').toString(), newUri: toWorkspaceUri('my-new/renamed-static/overlap-b').toString() },
						],
					},
				);
			} finally {
				releaseMiddleware();
				middleware.workspace.didRenameFiles = undefined;
			}
		});

		test('Did Delete Files with a folder URI without a trailing slash', async () => {
			const feature = client.getFeature(lsclient.DidDeleteFilesNotification.method);
			isDefined(feature);

			const registrationId = 'deleted-folders';
			feature.register({
				id: registrationId,
				registerOptions: { filters: [{ scheme: fsProvider.scheme, pattern: { glob: '**/deleted-folders/**/', matches: 'folder' } }] }
			});
			try {
				const files = [toWorkspaceUri('my/deleted-folders/folder-without-slash')];
				await fsProvider.createDirectory(files[0]);
				// eslint-disable-next-line no-async-promise-executor
				await new Promise<vscode.WorkspaceEdit>(async (resolve, reject) => {
					const featureWithWillDelete = feature as any as { willDelete(e: vscode.FileWillDeleteEvent): void };
					featureWithWillDelete.willDelete({ files, waitUntil: resolve, token: tokenSource.token });
					reject(new Error('Feature unexpectedly did not call waitUntil synchronously'));
				});
				await deleteTestItems(files);

				await feature.send({ files });
				await ensureNotificationReceived(
					'delete',
					{
						files: [
							{ uri: toWorkspaceUri('my/deleted-folders/folder-without-slash').toString() },
						],
					},
				);
			} finally {
				feature.unregister(registrationId);
			}
		});

		async function createTestItems(items: vscode.Uri[]): Promise<void> {
			for (const item of items) {
				if (item.path.endsWith('/')) {
					await fsProvider.createDirectory(item);
				}
				else {
					await fsProvider.writeFile(item, new Uint8Array(), { create: true, overwrite: false });
				}
			}
		}

		async function deleteTestItems(items: vscode.Uri[]): Promise<void> {
			for (const item of items) {
				await fsProvider.delete(item, { recursive: true });
			}
		}
	});

	test('Semantic Tokens', async () => {
		const provider = client.getFeature(lsclient.SemanticTokensRegistrationType.method).getProvider(document);
		const rangeProvider = provider?.range;
		isDefined(rangeProvider);
		const rangeResult = (await rangeProvider.provideDocumentRangeSemanticTokens(document, range, tokenSource.token)) as vscode.SemanticTokens;
		assert.ok(rangeResult !== undefined);

		let middlewareCalled: boolean = false;
		middleware.provideDocumentRangeSemanticTokens = (d, r, t, n) => {
			middlewareCalled = true;
			return n(d, r, t);
		};
		await rangeProvider.provideDocumentRangeSemanticTokens(document, range, tokenSource.token);
		middleware.provideDocumentRangeSemanticTokens = undefined;
		assert.strictEqual(middlewareCalled, true);

		const fullProvider = provider?.full;
		isDefined(fullProvider);
		const fullResult = (await fullProvider.provideDocumentSemanticTokens(document, tokenSource.token)) as vscode.SemanticTokens;
		assert.ok(fullResult !== undefined);

		middlewareCalled = false;
		middleware.provideDocumentSemanticTokens = (d, t, n) => {
			middlewareCalled = true;
			return n(d, t);
		};
		await fullProvider.provideDocumentSemanticTokens(document, tokenSource.token);
		middleware.provideDocumentSemanticTokens = undefined;
		assert.strictEqual(middlewareCalled, true);

		middlewareCalled = false;
		middleware.provideDocumentSemanticTokensEdits = (d, i, t, n) => {
			middlewareCalled = true;
			return n(d, i, t);
		};
		await fullProvider.provideDocumentSemanticTokensEdits!(document, '2', tokenSource.token);
		middleware.provideDocumentSemanticTokensEdits = undefined;
		assert.strictEqual(middlewareCalled, true);
	});
	test('Linked Editing Ranges', async () => {
		const provider = client.getFeature(lsclient.LinkedEditingRangeRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.provideLinkedEditingRanges(document, position, tokenSource.token)) as vscode.LinkedEditingRanges;

		isInstanceOf(result, vscode.LinkedEditingRanges);
		isArray(result.ranges, vscode.Range, 1);
		rangeEqual(result.ranges[0], 1, 1, 1, 1);

		let middlewareCalled: boolean = false;
		middleware.provideLinkedEditingRange = (document, position, token, next) => {
			middlewareCalled = true;
			return next(document, position, token);
		};
		await provider.provideLinkedEditingRanges(document, position, tokenSource.token);
		middleware.provideTypeDefinition = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Document diagnostic pull', async () => {
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);
		const result: vsdiag.DocumentDiagnosticReport | undefined | null = (await provider.diagnostics.provideDiagnostics(document, undefined, tokenSource.token));
		isDefined(result);
		isFullDocumentDiagnosticReport(result);
		isArray(result.items, undefined, 1);
		const diag = result.items[0];
		rangeEqual(diag.range, 1, 1, 1, 1);
		assert.strictEqual(diag.message, 'diagnostic');

		let middlewareCalled: boolean = false;
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = (document, previousResultId, token, next) => {
			middlewareCalled = true;
			return next(document, previousResultId, token);
		};
		await provider.diagnostics.provideDiagnostics(document, undefined, tokenSource.token);
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Workspace diagnostic pull', async () => {
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);
		isDefined(provider.diagnostics.provideWorkspaceDiagnostics);
		await provider.diagnostics.provideWorkspaceDiagnostics([], tokenSource.token, (result) => {
			isDefined(result);
			isArray(result.items, undefined, 1);
		});

		let middlewareCalled: boolean = false;
		let reporterCalled: boolean = false;
		(middleware as DiagnosticProviderMiddleware).provideWorkspaceDiagnostics = (resultIds, token, reporter, next) => {
			middlewareCalled = true;
			return next(resultIds, token, (chunk) => {
				reporterCalled = true;
				reporter(chunk);
			});
		};
		await provider.diagnostics.provideWorkspaceDiagnostics([], tokenSource.token, () => {});
		(middleware as DiagnosticProviderMiddleware).provideWorkspaceDiagnostics = undefined;
		assert.strictEqual(middlewareCalled, true);
		assert.strictEqual(reporterCalled, true);
	});

	/**
	 * Runs a workspace diagnostic pull and returns the partial result tokens it
	 * registered progress handlers for, plus those still active after the pull
	 * settled. Only registrations made synchronously by this call are counted, so
	 * the client's background workspace pull doesn't interfere.
	 */
	async function workspacePullProgressHandlers(token: vscode.CancellationToken): Promise<{ registered: (string | number)[]; active: (string | number)[] }> {
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);
		isDefined(provider.diagnostics.provideWorkspaceDiagnostics);
		const progressHandlers: Map<string | number, unknown> = (client as any)._progressHandlers;
		const onProgress = sinon.spy(client, 'onProgress');
		let registered: (string | number)[];
		let pull: Promise<unknown>;
		try {
			pull = Promise.resolve(provider.diagnostics.provideWorkspaceDiagnostics([], token, () => {}));
			registered = onProgress.getCalls()
				.filter(call => call.args[0] === lsclient.WorkspaceDiagnosticRequest.partialResult)
				.map(call => call.args[1]);
		} finally {
			onProgress.restore();
		}
		await pull;
		return { registered, active: registered.filter(item => progressHandlers.has(item)) };
	}

	test('Workspace diagnostic pull does not register a progress handler when the client is not running', async () => {
		const isRunning = sinon.stub(client, 'isRunning').returns(false);
		let handlers: { registered: (string | number)[]; active: (string | number)[] };
		try {
			handlers = await workspacePullProgressHandlers(tokenSource.token);
		} finally {
			isRunning.restore();
		}
		assert.strictEqual(handlers.registered.length, 0, 'expected no progress handler to be registered');
		assert.strictEqual(handlers.active.length, 0, 'expected no active progress handler');
	});

	test('Workspace diagnostic pull disposes its progress handler when cancelled', async () => {
		const source = new vscode.CancellationTokenSource();
		const sendRequest = client.sendRequest.bind(client) as (...args: any[]) => Promise<any>;
		// Cancel once the response arrives, so the cancellation branch of the success handler runs.
		const stub = sinon.stub(client, 'sendRequest').callsFake(async (...args: any[]) => {
			const result = await sendRequest(...args);
			if (args[2] === source.token) {
				source.cancel();
			}
			return result;
		});
		let handlers: { registered: (string | number)[]; active: (string | number)[] };
		try {
			handlers = await workspacePullProgressHandlers(source.token);
		} finally {
			stub.restore();
			source.dispose();
		}
		assert.strictEqual(source.token.isCancellationRequested, true, 'expected the pull to be cancelled');
		assert.strictEqual(handlers.registered.length, 1, 'expected one progress handler to be registered');
		assert.strictEqual(handlers.active.length, 0, 'expected the progress handler to be disposed');
	});

	test('Workspace diagnostic pull disposes its progress handler when converting the report fails', async () => {
		const source = new vscode.CancellationTokenSource();
		const converter = client.protocol2CodeConverter;
		const asDiagnostics = converter.asDiagnostics.bind(converter) as (...args: any[]) => Promise<vscode.Diagnostic[]>;
		const stub = sinon.stub(converter, 'asDiagnostics').callsFake(async (...args: any[]) => {
			if (args[1] === source.token) {
				throw new Error('conversion failed');
			}
			return asDiagnostics(...args);
		});
		let handlers: { registered: (string | number)[]; active: (string | number)[] };
		try {
			handlers = await workspacePullProgressHandlers(source.token);
		} finally {
			stub.restore();
			source.dispose();
		}
		assert.strictEqual(handlers.registered.length, 1, 'expected one progress handler to be registered');
		assert.strictEqual(handlers.active.length, 0, 'expected the progress handler to be disposed');
	});

	test('Workspace diagnostic pull skips a report that fails to convert and keeps the rest', async () => {
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);
		isDefined(provider.diagnostics.provideWorkspaceDiagnostics);
		const source = new vscode.CancellationTokenSource();
		const sendRequest = client.sendRequest.bind(client) as (...args: any[]) => Promise<any>;
		// Append a report whose empty message makes VS Code's Diagnostic constructor throw.
		const stub = sinon.stub(client, 'sendRequest').callsFake(async (...args: any[]) => {
			const result = await sendRequest(...args);
			if (args[2] === source.token) {
				result.items.push({ kind: 'full', uri: 'file:///bad.txt', items: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: '' }] });
			}
			return result;
		});
		const errorLog = sinon.stub(client, 'error');
		const chunks: (vsdiag.WorkspaceDiagnosticReportPartialResult | null)[] = [];
		try {
			await provider.diagnostics.provideWorkspaceDiagnostics([], source.token, (chunk) => chunks.push(chunk));
		} finally {
			stub.restore();
			errorLog.restore();
			source.dispose();
		}
		assert.strictEqual(chunks.length, 1, 'expected the final report to be delivered');
		const items = chunks[0]?.items ?? [];
		assert.strictEqual(items.length, 1, 'expected the valid report to be kept');
		assert.notStrictEqual(items[0].uri.toString(), 'file:///bad.txt', 'expected the bad report to be skipped');
		assert.ok(errorLog.calledOnceWithExactly('Converting workspace diagnostics failed.', sinon.match.any, false), 'expected the conversion failure to be logged without a notification');
	});

	test('Workspace diagnostic pull keeps retrying after non-consecutive failures', async () => {
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);
		// The suite server's identifier disables the background workspace pull, so drive it directly.
		const requestor = (provider as any).diagnosticRequestor as { pullWorkspace(): void };
		const runtime = lsclient.RAL();
		const scheduled: (() => void)[] = [];
		// Capture the 2s workspace pull reschedules instead of waiting for them.
		lsclient.RAL.install({
			...runtime,
			timer: {
				...runtime.timer,
				setTimeout: (callback, milliseconds, ...args) => {
					if (milliseconds === 2000) {
						scheduled.push(() => callback(...args));
						return lsclient.Disposable.create(() => {});
					}
					return runtime.timer.setTimeout(callback, milliseconds, ...args);
				}
			}
		});
		let fail = false;
		(middleware as DiagnosticProviderMiddleware).provideWorkspaceDiagnostics = (resultIds, token, reporter, next) => {
			if (fail) {
				throw new Error('transient failure');
			}
			return next(resultIds, token, reporter);
		};
		const errorLog = sinon.stub(client, 'error');
		try {
			// Alternate failure and success for 12 pulls: 6 failures, never more than one in a row.
			for (let pull = 0; pull < 12; pull++) {
				fail = pull % 2 === 0;
				if (pull === 0) {
					requestor.pullWorkspace();
				} else {
					scheduled.shift()!();
				}
				const deadline = Date.now() + 2000;
				while (scheduled.length === 0 && Date.now() < deadline) {
					await waitForNextTurn();
				}
				assert.strictEqual(scheduled.length, 1, `expected a workspace pull to be rescheduled after pull ${pull + 1}`);
			}
			assert.strictEqual(errorLog.callCount, 6);
		} finally {
			errorLog.restore();
			lsclient.RAL.install(runtime);
			(middleware as DiagnosticProviderMiddleware).provideWorkspaceDiagnostics = undefined;
		}
	}).timeout(10000);

	test('Document diagnostic pull after quick reopen', async () => {
		await vscode.window.showTextDocument(document);
		let initialPullFinished: (() => void) | undefined;
		const initialPull = new Promise<void>((resolve) => {
			initialPullFinished = resolve;
		});
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = async (document, previousResultId, token, next) => {
			const result = await next(document, previousResultId, token);
			initialPullFinished?.();
			initialPullFinished = undefined;
			return result;
		};
		document = await vscode.languages.setTextDocumentLanguage(document, 'plaintext');
		await initialPull;
		await waitForNextTurn();

		let pullCount = 0;
		let releasePull!: () => void;
		const holdPull = new Promise<void>((resolve) => {
			releasePull = resolve;
		});
		let firstPullStarted!: () => void;
		const firstPull = new Promise<void>((resolve) => {
			firstPullStarted = resolve;
		});
		let firstPullFinished!: () => void;
		const firstPullDone = new Promise<void>((resolve) => {
			firstPullFinished = resolve;
		});
		let expectedEditPull: number | undefined;
		let editPullFinished!: () => void;
		const editPull = new Promise<void>((resolve) => {
			editPullFinished = resolve;
		});
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = async (document, previousResultId, token, next) => {
			const currentPull = ++pullCount;
			if (currentPull === 1) {
				firstPullStarted();
				await holdPull;
			}
			const result = await next(document, previousResultId, token);
			if (currentPull === 1) {
				firstPullFinished();
			}
			if (currentPull === expectedEditPull) {
				expectedEditPull = undefined;
				editPullFinished();
			}
			return result;
		};

		const changeLanguage = vscode.languages.setTextDocumentLanguage(document, 'bat');
		await firstPull;
		document = await changeLanguage;
		releasePull();
		await firstPullDone;
		await waitForNextTurn();

		expectedEditPull = pullCount + 1;
		const edit = new vscode.WorkspaceEdit();
		edit.insert(document.uri, new vscode.Position(0, 0), ' ');
		await vscode.workspace.applyEdit(edit);
		await editPull;
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = undefined;
		await revertAllDirty();
	}).timeout(5000);

	/**
	 * Makes the next document pull fail with the given error, then triggers
	 * another pull and waits for it to reach the provider. Returns the
	 * `Document pull failed` errors logged by the client.
	 */
	async function pullAgainAfterFailedPull(failure: Error): Promise<sinon.SinonSpyCall[]> {
		await vscode.window.showTextDocument(document);
		await waitForNextTurn();
		const provider = client.getFeature(lsclient.DocumentDiagnosticRequest.method)?.getProvider(document);
		isDefined(provider);

		let pullCount = 0;
		let failedPullStarted!: () => void;
		const failedPull = new Promise<void>((resolve) => {
			failedPullStarted = resolve;
		});
		let nextPullFinished!: () => void;
		const nextPull = new Promise<void>((resolve) => {
			nextPullFinished = resolve;
		});
		const errorLog = sinon.spy(client, 'error');
		(middleware as DiagnosticProviderMiddleware).provideDiagnostics = async (document, previousResultId, token, next) => {
			if (++pullCount === 1) {
				failedPullStarted();
				throw failure;
			}
			const result = await next(document, previousResultId, token);
			nextPullFinished();
			return result;
		};
		try {
			provider.onDidChangeDiagnosticsEmitter.fire();
			await failedPull;
			// Let pullAsync handle the failure before triggering the next pull.
			await waitForNextTurn();

			provider.onDidChangeDiagnosticsEmitter.fire();
			let timeout: NodeJS.Timeout | undefined;
			await Promise.race([
				nextPull,
				new Promise<never>((_, reject) => {
					timeout = setTimeout(() => reject(new Error('No document pull was sent after the failed pull.')), 1000);
				})
			]).finally(() => clearTimeout(timeout));
			return errorLog.getCalls().filter(call => typeof call.args[0] === 'string' && call.args[0].startsWith('Document pull failed'));
		} finally {
			(middleware as DiagnosticProviderMiddleware).provideDiagnostics = undefined;
			errorLog.restore();
		}
	}

	test('Document diagnostic pull after failed request', async () => {
		const failures = await pullAgainAfterFailedPull(new Error('pull failed'));
		assert.strictEqual(failures.length, 1, 'expected the failed pull to be logged once');
		assert.strictEqual(failures[0].args[1].message, 'pull failed');
	}).timeout(5000);

	test('Document diagnostic pull after server cancellation without retrigger', async () => {
		const failures = await pullAgainAfterFailedPull(new lsclient.LSPCancellationError({ retriggerRequest: false }));
		assert.strictEqual(failures.length, 0, 'a server cancellation without retrigger must not be reported as a failure');
	}).timeout(5000);

	test('Type Hierarchy', async () => {
		const provider = client.getFeature(lsclient.TypeHierarchyPrepareRequest.method).getProvider(document);
		isDefined(provider);
		const result = (await provider.prepareTypeHierarchy(document, position, tokenSource.token)) as vscode.TypeHierarchyItem[];

		isArray(result, vscode.TypeHierarchyItem, 1);
		const item = result[0];

		let middlewareCalled: boolean = false;
		middleware.prepareTypeHierarchy = (d, p, t, n) => {
			middlewareCalled = true;
			return n(d, p, t);
		};
		await provider.prepareTypeHierarchy(document, position, tokenSource.token);
		middleware.prepareTypeHierarchy = undefined;
		assert.strictEqual(middlewareCalled, true);

		const incoming = (await provider.provideTypeHierarchySupertypes(item, tokenSource.token)) as vscode.TypeHierarchyItem[];
		isArray(incoming, vscode.TypeHierarchyItem, 1);
		middlewareCalled = false;
		middleware.provideTypeHierarchySupertypes = (i, t, n) => {
			middlewareCalled = true;
			return n(i, t);
		};
		await provider.provideTypeHierarchySupertypes(item, tokenSource.token);
		middleware.provideTypeHierarchySupertypes = undefined;
		assert.strictEqual(middlewareCalled, true);

		const outgoing = (await provider.provideTypeHierarchySubtypes(item, tokenSource.token)) as vscode.TypeHierarchyItem[];
		isArray(outgoing, vscode.TypeHierarchyItem, 1);
		middlewareCalled = false;
		middleware.provideTypeHierarchySubtypes = (i, t, n) => {
			middlewareCalled = true;
			return n(i, t);
		};
		await provider.provideTypeHierarchySubtypes(item, tokenSource.token);
		middleware.provideTypeHierarchySubtypes = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Inline Values', async () => {
		const providerData = client.getFeature(lsclient.InlineValueRequest.method).getProvider(document);
		isDefined(providerData);
		const provider = providerData.provider;
		const results = (await provider.provideInlineValues(document, range, { frameId: 1, stoppedLocation: range }, tokenSource.token));

		isArray(results, undefined, 3);

		for (const r of results) {
			rangeEqual(r.range, 1, 2, 3, 4);
		}

		assert.ok(results[0] instanceof vscode.InlineValueText);
		assert.strictEqual((results[0] as vscode.InlineValueText).text, 'text');

		assert.ok(results[1] instanceof vscode.InlineValueVariableLookup);
		assert.strictEqual((results[1] as vscode.InlineValueVariableLookup).variableName, 'variableName');

		assert.ok(results[2] instanceof vscode.InlineValueEvaluatableExpression);
		assert.strictEqual((results[2] as vscode.InlineValueEvaluatableExpression).expression, 'expression');

		let middlewareCalled: boolean = false;
		middleware.provideInlineValues = (d, r, c, t, n) => {
			middlewareCalled = true;
			return n(d, r, c, t);
		};
		await provider.provideInlineValues(document, range, { frameId: 1, stoppedLocation: range }, tokenSource.token);
		middleware.provideInlineValues = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Inlay Hints', async () => {
		const providerData = client.getFeature(lsclient.InlayHintRequest.method).getProvider(document);
		isDefined(providerData);
		const provider = providerData.provider;
		const results = (await provider.provideInlayHints(document, range, tokenSource.token));

		isArray(results, undefined, 2);

		const hint = results[0];
		positionEqual(hint.position, 1, 1);
		assert.strictEqual(hint.kind, vscode.InlayHintKind.Type);
		const label = hint.label;
		isArray(label as [], vscode.InlayHintLabelPart, 1);
		assert.strictEqual((label as vscode.InlayHintLabelPart[])[0].value, 'type');

		let middlewareCalled: boolean = false;
		middleware.provideInlayHints = (d, r, t, n) => {
			middlewareCalled = true;
			return n(d, r, t);
		};
		await provider.provideInlayHints(document, range, tokenSource.token);
		middleware.provideInlayHints = undefined;
		assert.strictEqual(middlewareCalled, true);
		assert.ok(typeof provider.resolveInlayHint === 'function');

		assert.strictEqual(hint.textEdits, undefined);
		const resolvedHint = await provider.resolveInlayHint!(hint, tokenSource.token);
		assert.strictEqual((resolvedHint?.label as vscode.InlayHintLabelPart[])[0].tooltip, 'tooltip');
		assert.strictEqual(resolvedHint?.textEdits?.length, 1);
		const edit = resolvedHint?.textEdits![0];
		isDefined(edit);
		rangeEqual(edit.range, 1, 1, 1, 1);
		assert.strictEqual(edit.newText, 'number');
	});

	test('Inline Completions', async () => {
		const providerData = client.getFeature(lsclient.InlineCompletionRequest.method)?.getProvider(document);
		isDefined(providerData);
		const results = (await providerData.provideInlineCompletionItems(document, position, { triggerKind: 1, selectedCompletionInfo: {range, text: 'text'} }, tokenSource.token)) as vscode.InlineCompletionItem[];

		isArray(results, vscode.InlineCompletionItem, 1);

		rangeEqual(results[0].range!, 1, 2, 3, 4);
		assert.strictEqual(results[0].filterText!, 'te');
		assert.strictEqual(results[0].insertText, 'text inline');

		let middlewareCalled: boolean = false;
		middleware.provideInlineCompletionItems = (d, r, c, t, n) => {
			middlewareCalled = true;
			return n(d, r, c, t);
		};
		await providerData.provideInlineCompletionItems(document, position, { triggerKind: 0, selectedCompletionInfo: undefined }, tokenSource.token);
		middleware.provideInlineCompletionItems = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('Workspace symbols', async () => {
		const providers = client.getFeature(lsclient.WorkspaceSymbolRequest.method).getProviders();
		isDefined(providers);
		assert.strictEqual(providers.length, 1);
		const provider = providers[0];
		const results = await provider.provideWorkspaceSymbols('', tokenSource.token);
		isArray(results, undefined, 1);

		assert.strictEqual(results.length, 1);
		rangeEqual(results[0].location.range, 0, 0, 0, 0);

		const symbol = await provider.resolveWorkspaceSymbol!(results[0], tokenSource.token);
		isDefined(symbol);
		rangeEqual(symbol.location.range, 1, 2, 3, 4);
	});

	test('Text Document Content', async () => {
		const providers = client.getFeature(lsclient.TextDocumentContentRequest.method)?.getProviders();
		isDefined(providers);
		assert.strictEqual(providers.length, 1);
		const provider = providers[0].provider;
		const result = await provider.provideTextDocumentContent(vscode.Uri.parse('content-test:///test.txt'), tokenSource.token);
		assert.strictEqual(result, 'Some test content');

		let middlewareCalled: boolean = false;
		middleware.provideTextDocumentContent = (uri, token, next) => {
			middlewareCalled = true;
			return next(uri, token);
		};
		await provider.provideTextDocumentContent(vscode.Uri.parse('content-test:///test.txt'), tokenSource.token);
		middleware.provideTextDocumentContent = undefined;
		assert.strictEqual(middlewareCalled, true);
	});

	test('General middleware', async () => {
		let middlewareCallCount = 0;

		// Add a general middleware for both requests and notifications
		middleware.sendRequest = (type, param, token, next) => {
			middlewareCallCount++;
			return next(type, param, token);
		};

		middleware.sendNotification = (type, next, params) => {
			middlewareCallCount++;
			return next(type, params);
		};

		// Send a request
		const definitionProvider = client.getFeature(lsclient.DefinitionRequest.method).getProvider(document);
		isDefined(definitionProvider);
		await definitionProvider.provideDefinition(document, position, tokenSource.token);

		// Send a notification
		const notificationProvider = client.getFeature(lsclient.DidSaveTextDocumentNotification.method).getProvider(document);
		isDefined(notificationProvider);
		await notificationProvider.send(document);

		// Verify that both the request and notification went through the middleware
		middleware.sendRequest = undefined;
		middleware.sendNotification = undefined;
		assert.strictEqual(middlewareCallCount, 2);
	});

	test('applyEdit middleware', async () => {
		const middlewareEvents: Array<lsclient.ApplyWorkspaceEditParams> = [];
		let currentProgressResolver: (value: unknown) => void | undefined;

		middleware.workspace = middleware.workspace || {};
		middleware.workspace.handleApplyEdit = async (params, next) => {
			middlewareEvents.push(params);
			setImmediate(currentProgressResolver);
			return next(params, tokenSource.token);
		};

		// Trigger sample applyEdit event.
		await new Promise<unknown>((resolve) => {
			currentProgressResolver = resolve;
			void client.sendRequest(
				new lsclient.ProtocolRequestType<any, null, never, any, any>('testing/sendApplyEdit'),
				{},
				tokenSource.token,
			);
		});

		middleware.workspace.handleApplyEdit = undefined;

		// Ensure event was handled.
		assert.deepStrictEqual(middlewareEvents, [{ label: 'Apply Edit', edit: {} }]);
	});

});

function createNotebookData(): vscode.NotebookData {
	return new vscode.NotebookData(
		[
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, '# This program prints Hello, world!' , 'python'),
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print(\'Hello, world!\')', 'python')
		],
	);
}

suite('Full notebook tests', () => {

	const documentSelector: lsclient.DocumentSelector = [{ language: 'python' }];

	function createClient(): lsclient.LanguageClient {
		const serverModule = path.join(__dirname, './servers/fullNotebookServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};

		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector,
			synchronize: {},
			initializationOptions: {},
			middleware: {},
		};
		(clientOptions as ({ $testMode?: boolean })).$testMode = true;

		const result = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		result.registerProposedFeatures();
		return result;
	}

	let client: lsclient.LanguageClient;

	suiteSetup(async () => {
		client = createClient();
		await client.start();
	});

	suiteTeardown(async () => {
		await client.stop();
	});

	// test('Notebook document: open', async (): Promise<void> => {
	// 	let textDocumentMiddlewareCalled: boolean = false;
	// 	client.middleware.didOpen = (e, n) => {
	// 		textDocumentMiddlewareCalled = true;
	// 		return n(e);
	// 	};
	// 	let middlewareCalled: boolean = false;
	// 	client.middleware.notebooks = {
	// 		didOpen: (nd, nc, n) => {
	// 			middlewareCalled = true;
	// 			return n(nd, nc);
	// 		}
	// 	};
	// 	await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
	// 	assert.strictEqual(textDocumentMiddlewareCalled, false);
	// 	client.middleware.didOpen = undefined;
	// 	assert.strictEqual(middlewareCalled, true);
	// 	client.middleware.notebooks = undefined;
	// 	const notified = await client.sendRequest(GotNotifiedRequest.type, lsclient.DidOpenNotebookDocumentNotification.method);
	// 	assert.strictEqual(notified, true);
	// 	await revertAllDirty();
	// });

	test('Notebook document: change', async (): Promise<void> => {
		let textDocumentMiddlewareCalled: boolean = false;
		client.middleware.didChange = (e, n) => {
			textDocumentMiddlewareCalled = true;
			return n(e);
		};
		let middlewareCalled: boolean = false;
		client.middleware.notebooks = {
			didChange: (ne, n) => {
				middlewareCalled = true;
				return n(ne);
			}
		};
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const provider = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method)?.getProvider(notebookDocument.cellAt(1))!;
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		const textDocument = notebookDocument.getCells()[0].document;
		const edit = new vscode.WorkspaceEdit;
		edit.insert(textDocument.uri, new vscode.Position(0,0), 'REM a comment\n');
		await vscode.workspace.applyEdit(edit);
		assert.strictEqual(textDocumentMiddlewareCalled, false, 'text document middleware called');
		client.middleware.didChange = undefined;
		assert.strictEqual(middlewareCalled, true, 'notebook middleware called');
		client.middleware.notebooks = undefined;
		const notified = await client.sendRequest(GotNotifiedRequest.type, lsclient.DidChangeNotebookDocumentNotification.method);
		assert.strictEqual(notified, true);
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		await revertAllDirty();
	});

	test('Notebook document: add unmonitored cell', async(): Promise<void> => {
		await client.sendRequest(ClearNotifiedRequest.type, lsclient.DidChangeNotebookDocumentNotification.method);
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const provider = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method)?.getProvider(notebookDocument.cellAt(1))!;
		let onlyCellChanges: boolean = true;
		client.middleware.notebooks = {
			didChange: (ne, n) => {
				onlyCellChanges = ne.cells?.structure === undefined && ne.cells?.textContent === undefined;
				return n(ne);
			}
		};
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		const edit = new vscode.WorkspaceEdit;
		const notebookEdit = vscode.NotebookEdit.insertCells(0, [new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'console.log("Hello, world!")', 'typescript')]);
		edit.set(notebookDocument.uri, [notebookEdit]);
		await vscode.workspace.applyEdit(edit);
		client.middleware.notebooks = undefined;
		assert.strictEqual(onlyCellChanges, true, 'Only cell changes');
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		await revertAllDirty();
	});

	test('Notebook document: add monitored cell', async(): Promise<void> => {
		await client.sendRequest(ClearNotifiedRequest.type, lsclient.DidChangeNotebookDocumentNotification.method);
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const provider = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method)?.getProvider(notebookDocument.cellAt(1))!;
		let structuralChange: boolean = false;
		client.middleware.notebooks = {
			didOpen(notebookDocument, cells, next) {
				return next(notebookDocument, cells);
			},
			didChange: (ne, n) => {
				structuralChange = structuralChange || ne.cells?.structure !== undefined;
				return n(ne);
			}
		};
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		const edit = new vscode.WorkspaceEdit;
		const notebookEdit = vscode.NotebookEdit.insertCells(0, [new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print("Hello, world!")', 'python')]);
		edit.set(notebookDocument.uri, [notebookEdit]);
		await vscode.workspace.applyEdit(edit);
		client.middleware.notebooks = undefined;
		assert.strictEqual(structuralChange, true, 'Structural changes');
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 3, 'Synchronized cells');
		await revertAllDirty();
	});

	test('Notebook document: change language id', async(): Promise<void> => {
		await client.sendRequest(ClearNotifiedRequest.type, lsclient.DidChangeNotebookDocumentNotification.method);
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const provider = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method)?.getProvider(notebookDocument.cellAt(1))!;
		let structuralChange: boolean = false;
		client.middleware.notebooks = {
			didOpen(notebookDocument, cells, next) {
				return next(notebookDocument, cells);
			},
			didChange: (ne, n) => {
				structuralChange = structuralChange || ne.cells?.structure !== undefined;
				return n(ne);
			}
		};
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		let edit = new vscode.WorkspaceEdit;
		let notebookEdit = vscode.NotebookEdit.replaceCells(new vscode.NotebookRange(0, 1), [new vscode.NotebookCellData(vscode.NotebookCellKind.Code, notebookDocument.cellAt(0).document.getText(), 'typescript')]);
		edit.set(notebookDocument.uri, [notebookEdit]);
		await vscode.workspace.applyEdit(edit);
		assert.strictEqual(structuralChange, true, 'Structural changes');
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 1, 'Synchronized cells');

		structuralChange = false;
		edit = new vscode.WorkspaceEdit;
		notebookEdit = vscode.NotebookEdit.replaceCells(new vscode.NotebookRange(0, 1), [new vscode.NotebookCellData(vscode.NotebookCellKind.Code, notebookDocument.cellAt(0).document.getText(), 'python')]);
		edit.set(notebookDocument.uri, [notebookEdit]);
		await vscode.workspace.applyEdit(edit);
		client.middleware.notebooks = undefined;
		assert.strictEqual(structuralChange, true, 'Structural changes');
		assert.strictEqual(provider.getSynchronizedCells(notebookDocument)?.length, 2, 'Synchronized cells');
		await revertAllDirty();
	});

	test('Notebook document: getProvider', async (): Promise<void> => {
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const feature = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method);
		const provider = feature?.getProvider(notebookDocument.getCells()[0]);
		isDefined(provider);
		await provider.sendDidCloseNotebookDocument(notebookDocument);
		const notified = await client.sendRequest(GotNotifiedRequest.type, lsclient.DidCloseNotebookDocumentNotification.method);
		assert.strictEqual(notified, true);
		await revertAllDirty();
	});

	test('Notebook document: pull diagnostics', async(): Promise<void> => {
		const notebook = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());

		// Send the diagnostics for the first cell.
		const report: proto.DocumentDiagnosticReport = {
			kind: 'full',
			items: [
				{ message: 'notebook-error', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 }} }
			]
		};
		await client.sendNotification(SetDiagnosticsNotification.method, { uri: notebook.cellAt(0).document.uri.toString(), report });

		// notebook has to be visible for diagnostics to be published.
		await vscode.window.showNotebookDocument(notebook);

		const promise = new Promise<void>((resolve) => {
			client.middleware.provideDiagnostics = async (doc, p, token, next) => {
				const result = await next(doc, p, token);
				if (result?.kind === 'full' && result?.items.length > 0) {
					// Need to be async so that the diagnostics are published.
					setTimeout(() => resolve(), 10);
				}
				return result;
			};
		});

		// Change the notebook cell, this should cause the diagnostics to be published.
		const edit = new vscode.WorkspaceEdit();
		edit.insert(notebook.cellAt(0).document.uri, new vscode.Position(0, 0), '# a comment\n');
		await vscode.workspace.applyEdit(edit);

		// Wait for the diagnostics to be published.
		await promise;
		const diagnostics = vscode.languages.getDiagnostics(notebook.cellAt(0).document.uri);
		assert.strictEqual(diagnostics.length, 1);
		const diagnostic = diagnostics[0];
		assert.strictEqual(diagnostic.message, 'notebook-error');

		await revertAllDirty();
	}).timeout(5000);

	test('Notebook document: text changes refresh dependent cells without waiting for background pulls', async(): Promise<void> => {
		const notebook = await vscode.workspace.openNotebookDocument('jupyter-notebook', new vscode.NotebookData([
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'value = 1', 'python'),
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'other = 2', 'python'),
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'value + other', 'python'),
			new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'const unrelated = 1;', 'javascript')
		]));
		const cellUris = new Set(notebook.getCells().map(cell => cell.document.uri.toString()));
		const expected = notebook.getCells().slice(0, 3).map(cell => cell.document.uri.toString());
		const opened = new Set<string>();
		const pulled: string[] = [];
		let observingChanges = false;
		client.middleware.provideDiagnostics = async (document, previousResultId, token, next) => {
			const uri = document instanceof vscode.Uri ? document.toString() : document.uri.toString();
			if (observingChanges && cellUris.has(uri)) {
				pulled.push(uri);
			}
			const result = await next(document, previousResultId, token);
			if (!observingChanges && cellUris.has(uri)) {
				opened.add(uri);
			}
			return result;
		};

		const runtime = lsclient.RAL();
		// Hold background pulls so the assertion does not depend on machine speed.
		lsclient.RAL.install({
			...runtime,
			timer: {
				...runtime.timer,
				setTimeout: (callback, milliseconds, ...args) => milliseconds === 500
					? lsclient.Disposable.create(() => {})
					: runtime.timer.setTimeout(callback, milliseconds, ...args)
			}
		});
		let listener: vscode.Disposable | undefined;
		let notificationTimeout: ReturnType<typeof setTimeout> | undefined;
		try {
			await vscode.window.showNotebookDocument(notebook);
			const deadline = Date.now() + 3000;
			while (opened.size < expected.length && Date.now() < deadline) {
				await waitForNextTurn();
			}
			assert.deepStrictEqual([...opened].sort(), [...expected].sort());
			await waitForNextTurn();
			observingChanges = true;
			const changed = new Promise<void>((resolve, reject) => {
				notificationTimeout = setTimeout(() => reject(new Error('No notebook text change notification was sent')), 3000);
				listener = client.getFeature(lsclient.NotebookDocumentSyncRegistrationType.method).onChangeNotificationSent(event => {
					if (event.notebook === notebook && event.cells?.textContent?.length) {
						resolve();
					}
				});
			});
			const edit = new vscode.WorkspaceEdit();
			edit.insert(notebook.cellAt(0).document.uri, new vscode.Position(0, 0), '# changed\n');
			assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
			await changed;
			await waitForNextTurn();
			assert.deepStrictEqual(pulled.sort(), [...expected].sort(), 'Pull each matching cell once, including unchanged dependent cells');
		} finally {
			clearTimeout(notificationTimeout);
			listener?.dispose();
			lsclient.RAL.install(runtime);
			client.middleware.provideDiagnostics = undefined;
			await revertAllDirty();
		}
	}).timeout(8000);

	test('Notebook document: reordering cells pulls diagnostics', async(): Promise<void> => {
		const notebook = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		await vscode.window.showNotebookDocument(notebook);

		const pulled: string[] = [];
		client.middleware.provideDiagnostics = async (doc, p, token, next) => {
			pulled.push(doc instanceof vscode.Uri ? doc.toString() : doc.uri.toString());
			return next(doc, p, token);
		};

		try {
			// Move the first cell down. This only changes the order of the cells.
			const firstUri = notebook.cellAt(0).document.uri.toString();
			const editor = vscode.window.activeNotebookEditor;
			isDefined(editor);
			editor.selection = new vscode.NotebookRange(0, 1);
			// Let the pulls caused by opening the notebook finish before observing.
			await new Promise<void>((resolve) => setTimeout(resolve, 500));
			pulled.length = 0;
			await vscode.commands.executeCommand('notebook.cell.moveDown');
			assert.strictEqual(notebook.cellAt(1).document.uri.toString(), firstUri);
			// Wait for a pull of the moved cell, with an upper bound.
			const deadline = Date.now() + 3000;
			while (!pulled.includes(firstUri) && Date.now() < deadline) {
				await new Promise<void>((resolve) => setTimeout(resolve, 50));
			}
			assert.ok(pulled.includes(firstUri), 'Expected the moved cell to be pulled after the cell order changed');
		} finally {
			client.middleware.provideDiagnostics = undefined;
			await revertAllDirty();
		}
	}).timeout(8000);
});

suite('Simple notebook tests', () => {

	const documentSelector: lsclient.DocumentSelector = [{ language: 'python', notebook: '*' }];

	function createClient(): lsclient.LanguageClient {
		const serverModule = path.join(__dirname, './servers/simpleNotebookServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};

		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector,
			synchronize: {},
			initializationOptions: {},
			middleware: {},
		};
		(clientOptions as ({ $testMode?: boolean })).$testMode = true;

		const result = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		result.registerProposedFeatures();
		return result;
	}

	let client: lsclient.LanguageClient;

	suiteSetup(async () => {
		client = createClient();
		await client.start();
	});

	suiteTeardown(async () => {
		await client.stop();
	});

	test('Notebook document: open', async (): Promise<void> => {
		let textDocumentMiddlewareCalled: boolean = false;
		client.middleware.didOpen = (e, n) => {
			textDocumentMiddlewareCalled = true;
			return n(e);
		};
		let notebookMiddlewareCalled: boolean = false;
		client.middleware.notebooks = {
			didOpen: (nd, nc, n) => {
				notebookMiddlewareCalled = true;
				return n(nd, nc);
			}
		};
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		assert.ok(notebookDocument !== undefined && notebookDocument.cellCount === 2, 'Notebook document created successful');
		assert.strictEqual(textDocumentMiddlewareCalled, true, 'text document middleware called');
		client.middleware.didOpen = undefined;
		assert.strictEqual(notebookMiddlewareCalled, false, 'notebook middleware called');
		client.middleware.notebooks = undefined;
		const notified = await client.sendRequest(GotNotifiedRequest.type, lsclient.DidOpenTextDocumentNotification.method);
		assert.strictEqual(notified, true, 'notification arrived on server');
		await revertAllDirty();
	});

	test('Notebook document: change', async (): Promise<void> => {
		let textDocumentMiddlewareCalled: boolean = false;
		client.middleware.didChange = (e, n) => {
			textDocumentMiddlewareCalled = true;
			return n(e);
		};
		let notebookMiddlewareCalled: boolean = false;
		client.middleware.notebooks = {
			didChange: (ne, n) => {
				notebookMiddlewareCalled = true;
				return n(ne);
			}
		};
		const notebookDocument = await vscode.workspace.openNotebookDocument('jupyter-notebook', createNotebookData());
		const textDocument = notebookDocument.getCells()[0].document;
		const edit = new vscode.WorkspaceEdit;
		edit.insert(textDocument.uri, new vscode.Position(0,0), '# Another comment\n');
		await vscode.workspace.applyEdit(edit);
		assert.strictEqual(textDocumentMiddlewareCalled, true, 'text document middleware called');
		client.middleware.didChange = undefined;
		assert.strictEqual(notebookMiddlewareCalled, false, 'notebook middleware called');
		client.middleware.notebooks = undefined;
		const notified = await client.sendRequest(GotNotifiedRequest.type, lsclient.DidChangeTextDocumentNotification.method);
		assert.strictEqual(notified, true, 'notification arrived on server');
		await revertAllDirty();
	});
});

namespace CrashNotification {
	export const type = new lsclient.NotificationType0('test/crash');
}

class CrashClient extends lsclient.LanguageClient {

	private resolve: (() => void) | undefined;
	public onCrash: Promise<void>;

	constructor(id: string, name: string, serverOptions: lsclient.ServerOptions, clientOptions: lsclient.LanguageClientOptions) {
		super(id, name, serverOptions, clientOptions);
		this.onCrash = new Promise((resolve) => {
			this.resolve = resolve;
		});
	}

	protected async handleConnectionClosed(): Promise<void> {
		await super.handleConnectionClosed();
		this.resolve!();
	}
}

suite('Server tests', () => {
	test('Concurrent starts reject when the server closes during initialization', async () => {
		const outputChannel = vscode.window.createOutputChannel('Initialization failure', { log: true });
		const client = new lsclient.LanguageClient('initialization-failure', 'Initialization failure', {
			module: path.join(__dirname, './servers/crashOnInitializeServer.js'),
			transport: lsclient.TransportKind.ipc,
		}, {
			outputChannel,
			initializationFailedHandler: () => false,
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => ({ action: lsclient.CloseAction.DoNotRestart, handled: true }),
			}
		});
		// The initialization error path also calls stop(), which independently
		// rejects for a non-running client. Isolate the promises returned by start().
		const stop = sinon.stub(client, 'stop').resolves();
		try {
			// Observing both calls also handles the shared startup rejection, even
			// if one caller incorrectly loses that promise when the connection closes.
			const results = await Promise.allSettled([client.start(), client.start()]);
			assert.strictEqual(results[0].status, 'rejected');
			assert.strictEqual(results[1].status, 'rejected');
			assert.strictEqual(results[0].reason, results[1].reason);
			assert.match(String(results[0].reason), /Pending response rejected since connection got disposed/);
		} finally {
			await client.dispose();
			stop.restore();
			client.diagnostics?.dispose();
			outputChannel.dispose();
		}
	}).timeout(5000);

	test('A refused initialization stops the client without an unhandled rejection', async () => {
		const outputChannel = vscode.window.createOutputChannel('Initialization refused', { log: true });
		const client = new lsclient.LanguageClient('initialization-refused', 'Initialization refused', {
			module: path.join(__dirname, './servers/failInitializeServer.js'),
			transport: lsclient.TransportKind.ipc,
		}, {
			outputChannel,
			initializationFailedHandler: () => false,
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => ({ action: lsclient.CloseAction.DoNotRestart, handled: true }),
			}
		});
		// The client moves from StartFailed to Stopped when the server's connection closes.
		const stopped = new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Stopped) {
					listener.dispose();
					resolve();
				}
			});
		});
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		const stop = sinon.spy(client, 'stop');
		try {
			await assert.rejects(client.start(), /Initialization refused/);
			// The client still stops after the failure, so the Node client terminates the
			// server process, which closes the connection. The process has then also logged
			// its exit, so the output channel can be disposed.
			assert.strictEqual(stop.callCount, 1);
			await stopped;
			assert.deepStrictEqual(unhandled, []);
		} finally {
			process.off('unhandledRejection', onUnhandled);
			stop.restore();
			await client.dispose();
			client.diagnostics?.dispose();
			outputChannel.dispose();
		}
	}).timeout(10000);

	function createRetryClient(server: string, initializationFailedHandler?: lsclient.InitializationFailedHandler): lsclient.LanguageClient {
		// The client owns its output channel: it logs the server's exit after start() and
		// stop() settle, and recreates a channel it already disposed on stop.
		return new lsclient.LanguageClient('initialization-retry', 'Initialization retry', {
			module: path.join(__dirname, './servers', server),
			transport: lsclient.TransportKind.ipc,
		}, {
			initializationFailedHandler,
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => ({ action: lsclient.CloseAction.DoNotRestart, handled: true }),
			}
		});
	}

	async function withUnhandledRejections(body: (unhandled: unknown[]) => Promise<void>): Promise<void> {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			await body(unhandled);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	}

	test('Start resolves once a retried initialization succeeds', async () => {
		const handler = sinon.stub().returns(true);
		const client = createRetryClient('retryInitializeServer.js', handler);
		try {
			await withUnhandledRejections(async (unhandled) => {
				await client.start();
				assert.strictEqual(handler.callCount, 1);
				assert.strictEqual(client.state, lsclient.State.Running);
				assert.strictEqual(client.isRunning(), true);
				// A second start shares the settled start promise.
				await client.start();
				await client.stop();
				assert.strictEqual(client.state, lsclient.State.Stopped);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			await client.dispose();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Start rejects when a retried initialization fails again', async () => {
		const handler = sinon.stub();
		handler.onFirstCall().returns(true);
		handler.returns(false);
		// The server fails the retry with a distinct error, so the final error is observable.
		const client = createRetryClient('retryThenFailInitializeServer.js', handler);
		const stopped = new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Stopped) {
					listener.dispose();
					resolve();
				}
			});
		});
		const stop = sinon.spy(client, 'stop');
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Initialization failed after retry/);
				assert.strictEqual(handler.callCount, 2);
				assert.match(String(handler.secondCall.args[0]), /Initialization failed after retry/);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				assert.strictEqual(stop.callCount, 1);
				await stopped;
				assert.notStrictEqual(client.state, lsclient.State.Running);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			stop.restore();
			await client.dispose();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Start waits for the retry choice of a retryable initialization error', async () => {
		const client = createRetryClient('retryInitializeServer.js');
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves({ title: 'Retry', id: 'retry' } as any);
		try {
			await withUnhandledRejections(async (unhandled) => {
				await client.start();
				assert.deepStrictEqual(showErrorMessage.getCalls().map(call => call.args), [['Initialization refused', { title: 'Retry', id: 'retry' }]]);
				assert.strictEqual(client.state, lsclient.State.Running);
				await client.stop();
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			showErrorMessage.restore();
			await client.dispose();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Start rejects when the retry choice of a retryable initialization error is dismissed', async () => {
		const client = createRetryClient('retryInitializeServer.js');
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		const stopped = new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Stopped) {
					listener.dispose();
					resolve();
				}
			});
		});
		const stop = sinon.spy(client, 'stop');
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Initialization refused/);
				// The retry choice is offered once; the failed start is then reported as well.
				assert.deepStrictEqual(showErrorMessage.firstCall.args, ['Initialization refused', { title: 'Retry', id: 'retry' }]);
				assert.strictEqual(showErrorMessage.getCalls().filter(call => call.args[0] === 'Initialization refused').length, 1);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				assert.strictEqual(stop.callCount, 1);
				await stopped;
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			stop.restore();
			showErrorMessage.restore();
			await client.dispose();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Start rejects with the final error when the retry chosen for an initialization error fails', async () => {
		const client = createRetryClient('retryThenFailInitializeServer.js');
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage');
		showErrorMessage.withArgs('Initialization refused').resolves({ title: 'Retry', id: 'retry' } as any);
		showErrorMessage.resolves(undefined);
		const stopped = new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Stopped) {
					listener.dispose();
					resolve();
				}
			});
		});
		const stop = sinon.spy(client, 'stop');
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Initialization failed after retry/);
				// Retry is offered for the first error only; the final error can't be retried.
				assert.deepStrictEqual(showErrorMessage.withArgs('Initialization refused').getCalls().map(call => call.args), [['Initialization refused', { title: 'Retry', id: 'retry' }]]);
				assert.strictEqual(showErrorMessage.withArgs('Initialization failed after retry', sinon.match.object).callCount, 0);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				// Only the failed retry stops the client, which terminates the server process.
				assert.strictEqual(stop.callCount, 1);
				await stopped;
				assert.strictEqual(stop.callCount, 1);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			stop.restore();
			showErrorMessage.restore();
			await client.dispose();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Start rejects when the connection closes while the retry choice is shown', async () => {
		const client = createRetryClient('exitOnInitializeRetryServer.js');
		// Keep the retry choice open until the test answers it.
		let answer!: (item: vscode.MessageItem | undefined) => void;
		const choice = new Promise<vscode.MessageItem | undefined>(resolve => answer = resolve);
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage');
		showErrorMessage.withArgs('Initialization refused').returns(choice as any);
		showErrorMessage.resolves(undefined);
		const initialize = sinon.spy(client as any, 'initialize');
		// The client must not stop after the close: the close handling already did. A failed
		// start can't be stopped either, so the stub also keeps dispose() from rejecting.
		const stop = sinon.stub(client, 'stop').resolves();
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Connection to server got closed before initialization was retried/);
				assert.strictEqual(showErrorMessage.withArgs('Initialization refused').callCount, 1);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				// Answering the stale choice afterwards changes nothing.
				answer({ title: 'Retry', id: 'retry' } as vscode.MessageItem);
				await new Promise(resolve => setTimeout(resolve, 100));
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				assert.strictEqual(stop.callCount, 0);
				assert.strictEqual(initialize.callCount, 1);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			answer(undefined);
			initialize.restore();
			showErrorMessage.restore();
			await client.dispose();
			stop.restore();
			client.diagnostics?.dispose();
		}
	}).timeout(10000);

	test('Stop fails if server crashes after shutdown request', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/crashOnShutdownServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		await client.start();

		await assert.rejects(async () => {
			await client.stop();
		}, /Pending response rejected since connection got disposed/);
		assert.strictEqual(client.needsStart(), true);
		assert.strictEqual(client.needsStop(), false);

		// Stopping again should be a no-op.
		await client.stop();
		assert.strictEqual(client.needsStart(), true);
		assert.strictEqual(client.needsStop(), false);
	});

	test('Server crash during stop is logged without a notification', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/crashOnShutdownServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const closed = sinon.spy(() => ({ action: lsclient.CloseAction.DoNotRestart }));
		const clientOptions: lsclient.LanguageClientOptions = {
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed,
			}
		};
		const client = new CrashClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		const sandbox = sinon.createSandbox();
		let crashTimeout: ReturnType<typeof setTimeout> | undefined;
		try {
			await client.start();
			const errorLog = sandbox.spy(client, 'error');
			const showErrorMessage = sandbox.stub(vscode.window, 'showErrorMessage').resolves(undefined);
			await assert.rejects(async () => {
				await client.stop();
			}, /Pending response rejected since connection got disposed/);
			// stop() rejecting does not itself guarantee that the close handler has finished.
			// Bound the wait so a missing close event cannot leave the global stub installed.
			await Promise.race([
				client.onCrash,
				new Promise<never>((_, reject) => {
					crashTimeout = setTimeout(() => reject(new Error('Timed out waiting for the close handler')), 2000);
				})
			]);

			assert.strictEqual(closed.called, false, 'errorHandler.closed() must not be called during stop()');
			const closeLog = errorLog.getCalls().find(call => /Connection to server got closed/.test(call.args[0]));
			assert.ok(closeLog !== undefined, 'expected the close to be logged');
			assert.strictEqual(closeLog.args[2], false, 'the close must not request a notification');
			assert.strictEqual(showErrorMessage.called, false, 'no error notification must be shown');
		} finally {
			clearTimeout(crashTimeout);
			sandbox.restore();
			// Only a client that is still running needs stopping. `dispose()` on a
			// client that failed to start throws and would mask the original failure.
			if (client.needsStop()) {
				await client.dispose();
			}
		}
	});

	test('Stop fails if server shutdown request times out', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/timeoutOnShutdownServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		await client.start();
		const serverPid = client.serverProcess?.pid;
		assert.strictEqual(typeof serverPid, 'number');

		await assert.rejects(async () => {
			await client.stop(100);
		}, /Stopping the server timed out/);
		await waitForProcessExit(serverPid!, 5000);
	}).timeout(7500);

	test('Server can\'t be stopped right after start', async() => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/startStopServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		void client.start();
		await assert.rejects(async () => {
			await client.stop();
		}, /Client is not running and can't be stopped/);

		await client.start();
		await client.stop();
	});

	test('Start works if the global Promise has no finally', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/nullServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		await withPromiseWithoutFinally(() => client.start());
		assert.strictEqual(client.state, lsclient.State.Running);

		await client.stop();
		assert.strictEqual(client.state, lsclient.State.Stopped);
	});

	test('Stop works if the global Promise has no finally', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/nullServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		await client.start();
		assert.strictEqual(client.state, lsclient.State.Running);

		await withPromiseWithoutFinally(() => client.stop());
		assert.strictEqual(client.state, lsclient.State.Stopped);
	});

	test('Test state change events', async() => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/nullServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		let state: lsclient.State | undefined;
		client.onDidChangeState(event => {
			state = event.newState;
		});
		await client.start();
		assert.strictEqual(state, lsclient.State.Running, 'First start');

		await client.stop();
		assert.strictEqual(state, lsclient.State.Stopped, 'First stop');

		await client.start();
		assert.strictEqual(state, lsclient.State.Running, 'Second start');

		await client.stop();
		assert.strictEqual(state, lsclient.State.Stopped, 'Second stop');
	});

	test('Test state change events on crash', async () => {
		const serverOptions: lsclient.ServerOptions = {
			module: path.join(__dirname, './servers/crashServer.js'),
			transport: lsclient.TransportKind.ipc,
		};
		const clientOptions: lsclient.LanguageClientOptions = {};
		const client = new CrashClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		let states: lsclient.State[] = [];
		client.onDidChangeState(event => {
			states.push(event.newState);
		});
		await client.start();
		assert.strictEqual(states.length, 2, 'First start');
		assert.strictEqual(states[0], lsclient.State.Starting);
		assert.strictEqual(states[1], lsclient.State.Running);

		states = [];
		await client.sendNotification(CrashNotification.type);
		await client.onCrash;

		await client.start();
		assert.strictEqual(states.length, 3, 'Restart after crash');
		assert.strictEqual(states[0], lsclient.State.Stopped);
		assert.strictEqual(states[1], lsclient.State.Starting);
		assert.strictEqual(states[2], lsclient.State.Running);

		states = [];
		await client.stop();
		assert.strictEqual(states.length, 1, 'After stop');
		assert.strictEqual(states[0], lsclient.State.Stopped);
	});
});

suite('Asynchronous initialize params', () => {
	type ReceivedParams = { initializationOptions: any; processId: number | null; fillOrder?: string[] };
	type FillOrderParams = lsclient.InitializeParams & { fillOrder?: string[] };

	const serverModule = path.join(__dirname, './servers/initializeParamsServer.js');

	function createClient(clientOptions: lsclient.LanguageClientOptions = {}): lsclient.LanguageClient {
		return new lsclient.LanguageClient('initialize-params', 'Initialize params', {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		}, {
			...clientOptions,
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => ({ action: lsclient.CloseAction.DoNotRestart, handled: true }),
			}
		});
	}

	function delay(ms: number): Promise<void> {
		return new Promise(resolve => setTimeout(resolve, ms));
	}

	function receivedParams(client: lsclient.LanguageClient): Promise<ReceivedParams> {
		return client.sendRequest<ReceivedParams>('initializeParams');
	}

	class FillFeature implements lsclient.StaticFeature {
		public calls = 0;
		constructor(private readonly fill: (params: FillOrderParams) => void | Promise<void>) {
		}
		getState(): lsclient.FeatureState {
			return { kind: 'static' };
		}
		fillInitializeParams(params: lsclient.InitializeParams): void | Promise<void> {
			this.calls++;
			return this.fill(params);
		}
		fillClientCapabilities(): void {
		}
		initialize(): void {
		}
		clear(): void {
		}
	}

	function pushFillOrder(params: FillOrderParams, name: string): void {
		(params.fillOrder ??= []).push(name);
	}

	// A start that fails before the initialize request leaves the server process running.
	// Kill it and wait until the client noticed that the connection closed.
	async function killServer(client: lsclient.LanguageClient): Promise<void> {
		const stopped = new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Stopped) {
					listener.dispose();
					resolve();
				}
			});
		});
		client.serverProcess?.kill();
		await stopped;
	}

	async function withUnhandledRejections(body: (unhandled: unknown[]) => Promise<void>): Promise<void> {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			await body(unhandled);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	}

	test('Sends the initialization options returned by an async function', async () => {
		const client = createClient({
			initializationOptions: async () => {
				await delay(20);
				return { mode: 'async' };
			}
		});
		try {
			await client.start();
			const received = await receivedParams(client);
			assert.deepStrictEqual(received.initializationOptions, { mode: 'async' });
			await client.stop();
		} finally {
			await client.dispose();
		}
	}).timeout(10000);

	test('Sends the initialization options returned by a sync function or given as a value', async () => {
		for (const initializationOptions of [() => ({ mode: 'sync' }), { mode: 'sync' }]) {
			const client = createClient({ initializationOptions });
			try {
				await client.start();
				const received = await receivedParams(client);
				assert.deepStrictEqual(received.initializationOptions, { mode: 'sync' });
				await client.stop();
			} finally {
				await client.dispose();
			}
		}
	}).timeout(10000);

	test('Computes the initialization options again on restart', async () => {
		let count = 0;
		const client = createClient({
			initializationOptions: async () => {
				await delay(10);
				return { count: ++count };
			}
		});
		try {
			await client.start();
			assert.deepStrictEqual((await receivedParams(client)).initializationOptions, { count: 1 });
			await client.stop();
			await client.start();
			assert.deepStrictEqual((await receivedParams(client)).initializationOptions, { count: 2 });
			await client.stop();
		} finally {
			await client.dispose();
		}
	}).timeout(10000);

	test('Waits for features that fill the initialize params asynchronously', async () => {
		const client = createClient();
		const asyncFeature = new FillFeature(async (params) => {
			await delay(50);
			pushFillOrder(params, 'async');
		});
		let processIdSeenBySyncFeature: number | null | undefined;
		const syncFeature = new FillFeature((params) => {
			pushFillOrder(params, 'sync');
			processIdSeenBySyncFeature = params.processId;
		});
		client.registerFeatures([asyncFeature, syncFeature]);
		try {
			await client.start();
			const received = await receivedParams(client);
			// Features are called in registration order, so the sync feature runs after
			// the async feature finished.
			assert.deepStrictEqual(received.fillOrder, ['async', 'sync']);
			// The Node client still fills in its process id, after all features ran.
			assert.strictEqual(processIdSeenBySyncFeature, null);
			assert.strictEqual(received.processId, process.pid);
			await client.stop();
		} finally {
			await client.dispose();
		}
	}).timeout(10000);

	test('Fills the initialize params synchronously if no feature returns a promise', () => {
		class TestLanguageClient extends lsclient.LanguageClient {
			public fill(params: lsclient.InitializeParams): void | Promise<void> {
				return this.fillInitializeParams(params);
			}
		}
		const client = new TestLanguageClient('initialize-params', 'Initialize params', { module: serverModule, transport: lsclient.TransportKind.ipc }, {});
		client.registerFeature(new FillFeature((params) => pushFillOrder(params, 'sync')));
		const params = { processId: null, rootUri: null, capabilities: {} } as FillOrderParams;
		const result = client.fill(params);
		assert.strictEqual(result, undefined);
		assert.deepStrictEqual(params.fillOrder, ['sync']);
		assert.strictEqual(params.processId, process.pid);
	});

	test('Start fails if the initialization options function rejects', async () => {
		const client = createClient({
			initializationOptions: async () => {
				await delay(10);
				throw new Error('Computing initialization options failed');
			}
		});
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Computing initialization options failed/);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				assert.strictEqual(showErrorMessage.callCount, 1);
				assert.match(String(showErrorMessage.firstCall.args[0]), /couldn't create connection to server/);
				await killServer(client);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			showErrorMessage.restore();
			await client.dispose();
		}
	}).timeout(10000);

	test('Start fails if a feature rejects while filling the initialize params', async () => {
		const client = createClient();
		const failingFeature = new FillFeature(async () => {
			await delay(10);
			throw new Error('Filling initialize params failed');
		});
		const laterFeature = new FillFeature((params) => pushFillOrder(params, 'later'));
		client.registerFeatures([failingFeature, laterFeature]);
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		try {
			await withUnhandledRejections(async (unhandled) => {
				await assert.rejects(client.start(), /Filling initialize params failed/);
				assert.strictEqual(client.state, lsclient.State.StartFailed);
				assert.strictEqual(failingFeature.calls, 1);
				// Features after the failing one are not called.
				assert.strictEqual(laterFeature.calls, 0);
				await killServer(client);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			showErrorMessage.restore();
			await client.dispose();
		}
	}).timeout(10000);

	// Restarts the server once if it exits, then gives up.
	function createRestartingClient(clientOptions: lsclient.LanguageClientOptions = {}): lsclient.LanguageClient {
		let closed = 0;
		return new lsclient.LanguageClient('initialize-params', 'Initialize params', {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		}, {
			...clientOptions,
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => ({ action: closed++ === 0 ? lsclient.CloseAction.Restart : lsclient.CloseAction.DoNotRestart, handled: true }),
			}
		});
	}

	function deferred(): { promise: Promise<void>; resolve: () => void } {
		let resolve!: () => void;
		const promise = new Promise<void>(_resolve => resolve = _resolve);
		return { promise, resolve };
	}

	// Kills the server while the first start still prepares the initialize params. The client
	// restarts the server, and the preparation of the first start finishes after the restart.
	async function finishPreparingAfterRestart(client: lsclient.LanguageClient, preparing: Promise<void>, finishPreparing: () => void): Promise<void> {
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		try {
			await withUnhandledRejections(async (unhandled) => {
				let firstStartSettled = false;
				const firstStart = client.start().then(() => {
					firstStartSettled = true;
					throw new Error('The first start should not succeed.');
				}, (error) => {
					firstStartSettled = true;
					return error;
				});
				await preparing;
				const running = new Promise<void>(resolve => {
					const listener = client.onDidChangeState(event => {
						if (event.newState === lsclient.State.Running) {
							listener.dispose();
							resolve();
						}
					});
				});
				client.serverProcess?.kill();
				await running;
				const settledBeforePreparationFinished = firstStartSettled;

				finishPreparing();
				await delay(200);
				// The stale start must not touch the restarted client.
				assert.strictEqual(client.state, lsclient.State.Running);
				// The first start does not wait for its preparation once the connection closed.
				assert.strictEqual(settledBeforePreparationFinished, true);
				assert.match(String(await firstStart), /closed/);
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			showErrorMessage.restore();
		}
	}

	test('A stale start does not stop the restarted server once its initialization options resolve', async () => {
		const preparing = deferred();
		const release = deferred();
		let calls = 0;
		const client = createRestartingClient({
			initializationOptions: async () => {
				const call = ++calls;
				if (call === 1) {
					preparing.resolve();
					await release.promise;
				}
				return { call };
			}
		});
		try {
			await finishPreparingAfterRestart(client, preparing.promise, release.resolve);
			assert.deepStrictEqual((await receivedParams(client)).initializationOptions, { call: 2 });
			await client.stop();
		} finally {
			await client.dispose();
		}
	}).timeout(10000);

	test('A stale start does not call further features or stop the restarted server once a feature resolves', async () => {
		const preparing = deferred();
		const release = deferred();
		const client = createRestartingClient();
		const asyncFeature = new FillFeature(async (params) => {
			if (asyncFeature.calls === 1) {
				preparing.resolve();
				await release.promise;
			}
			pushFillOrder(params, 'async');
		});
		const laterFeature = new FillFeature((params) => pushFillOrder(params, 'later'));
		client.registerFeatures([asyncFeature, laterFeature]);
		try {
			await finishPreparingAfterRestart(client, preparing.promise, release.resolve);
			assert.strictEqual(asyncFeature.calls, 2);
			// Only the restarted start called the later feature.
			assert.strictEqual(laterFeature.calls, 1);
			assert.deepStrictEqual((await receivedParams(client)).fillOrder, ['async', 'later']);
			await client.stop();
		} finally {
			await client.dispose();
		}
	}).timeout(10000);

	test('A stale start does not initialize when the close handler resolves its options and restarts', async () => {
		const preparing = deferred();
		let releaseOptions!: (value: { call: number }) => void;
		let calls = 0;
		let closedCalls = 0;
		const client = new lsclient.LanguageClient('initialize-params', 'Initialize params', {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		}, {
			initializationOptions: () => {
				const call = ++calls;
				if (call === 1) {
					preparing.resolve();
					return new Promise<{ call: number }>(resolve => releaseOptions = resolve);
				}
				return { call };
			},
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => {
					// Settle the pending options from inside the close handler, before the
					// connection's closed promise has a chance to win the race.
					if (closedCalls++ === 0) {
						releaseOptions({ call: 1 });
						return { action: lsclient.CloseAction.Restart, handled: true };
					}
					return { action: lsclient.CloseAction.DoNotRestart, handled: true };
				}
			}
		});
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		try {
			await withUnhandledRejections(async (unhandled) => {
				const start = client.start();
				await preparing.promise;
				const running = new Promise<void>(resolve => {
					const listener = client.onDidChangeState(event => {
						if (event.newState === lsclient.State.Running) {
							listener.dispose();
							resolve();
						}
					});
				});
				client.serverProcess?.kill();
				await assert.rejects(start, /closed/);
				await running;
				await delay(200);
				// The stale start must not touch the restarted client.
				assert.strictEqual(client.state, lsclient.State.Running);
				assert.deepStrictEqual((await receivedParams(client)).initializationOptions, { call: 2 });
				assert.deepStrictEqual(unhandled, []);
			});
			await client.stop();
		} finally {
			showErrorMessage.restore();
			await client.dispose();
		}
	}).timeout(10000);

	test('A stale start does not call further features while the close handler is pending', async () => {
		const preparing = deferred();
		const release = deferred();
		const closeHandled = deferred();
		const client = new lsclient.LanguageClient('initialize-params', 'Initialize params', {
			module: serverModule,
			transport: lsclient.TransportKind.ipc,
		}, {
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: async () => {
					await closeHandled.promise;
					return { action: lsclient.CloseAction.DoNotRestart, handled: true };
				}
			}
		});
		const asyncFeature = new FillFeature(async () => {
			preparing.resolve();
			await release.promise;
		});
		const laterFeature = new FillFeature(() => undefined);
		client.registerFeatures([asyncFeature, laterFeature]);
		const showErrorMessage = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
		try {
			await withUnhandledRejections(async (unhandled) => {
				const start = client.start();
				await preparing.promise;
				client.serverProcess?.kill();
				await assert.rejects(start, /closed/);
				// The close handler has not finished yet when the feature resolves.
				release.resolve();
				await delay(100);
				assert.strictEqual(laterFeature.calls, 0);
				const stopped = new Promise<void>(resolve => {
					const listener = client.onDidChangeState(event => {
						if (event.newState === lsclient.State.Stopped) {
							listener.dispose();
							resolve();
						}
					});
				});
				closeHandled.resolve();
				await stopped;
				assert.deepStrictEqual(unhandled, []);
			});
		} finally {
			showErrorMessage.restore();
			// Let the close handling finish, so dispose finds the client stopped.
			closeHandled.resolve();
			await delay(100);
			await client.dispose();
		}
	}).timeout(10000);
});

suite('Server activation', () => {

	const uri: vscode.Uri = vscode.Uri.parse('lsptests://localhost/test.bat');
	const documentSelector: lsclient.DocumentSelector = [{ scheme: 'lsptests', language: 'bat' }];
	const position: vscode.Position = new vscode.Position(1, 1);
	let contentProviderDisposable!: vscode.Disposable;

	suiteSetup(async () => {
		contentProviderDisposable = vscode.workspace.registerTextDocumentContentProvider('lsptests', {
			provideTextDocumentContent: (_uri: vscode.Uri) => {
				return [
					'REM @ECHO OFF'
				].join('\n');
			}
		});

	});

	suiteTeardown(async () => {
		contentProviderDisposable.dispose();
	});

	function createClient(): lsclient.LanguageClient {
		const serverModule = path.join(__dirname, './servers/customServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};

		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector,
			synchronize: {},
			initializationOptions: {},
			middleware: {},
		};
		(clientOptions as ({ $testMode?: boolean })).$testMode = true;

		const result = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		result.registerProposedFeatures();
		return result;
	}

	test('Start server on request', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		const result: number = await client.sendRequest('request', { value: 10 });
		assert.strictEqual(client.state, lsclient.State.Running);
		assert.strictEqual(result, 11);
		await client.stop();
	});

	test('Start server fails on request when stopped once', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		const result: number = await client.sendRequest('request', { value: 10 });
		assert.strictEqual(client.state, lsclient.State.Running);
		assert.strictEqual(result, 11);
		await client.stop();
		await assert.rejects(async () => {
			await client.sendRequest('request', { value: 10 });
		}, /Client is not running/);
	});

	test('Start server on notification', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		await client.sendNotification('notification');
		assert.strictEqual(client.state, lsclient.State.Running);
		await client.stop();
	});

	test('Start server fails on notification when stopped once', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		await client.sendNotification('notification');
		assert.strictEqual(client.state, lsclient.State.Running);
		await client.stop();
		await assert.rejects(async () => {
			await client.sendNotification('notification');
		}, /Client is not running/);
	});

	test('Add pending request handler', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		let requestReceived: boolean = false;
		client.onRequest('request', () => {
			requestReceived = true;
		});
		await client.sendRequest('triggerRequest');
		assert.strictEqual(requestReceived, true);
		await client.stop();
	});

	test('Add pending notification handler', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		let notificationReceived: boolean = false;
		client.onNotification('notification', () => {
			notificationReceived = true;
		});
		await client.sendRequest('triggerNotification');
		assert.strictEqual(notificationReceived, true);
		await client.stop();
	});

	test('Starting disposed server fails', async () => {
		const client = createClient();
		await client.start();
		await client.dispose();
		await assert.rejects(async () => {
			await client.start();
		}, /Client got disposed and can't be restarted./);
	});

	async function checkServerStart(client: lsclient.LanguageClient, disposable: vscode.Disposable): Promise<void> {
		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				reject(new Error(`Server didn't start in 1000 ms.`));
			}, 1000);
			client.onDidChangeState((event) => {
				if (event.newState === lsclient.State.Running) {
					clearTimeout(timeout);
					disposable.dispose();
					resolve();
				}
			});
		});
	}

	test('Start server on document open', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		const uri: vscode.Uri = vscode.Uri.parse('lsptests://localhost/documentOpenTest.bat');
		const started = checkServerStart(client, vscode.workspace.onDidOpenTextDocument((document) => {
			if (vscode.languages.match([{ language: 'bat', scheme: 'lsptests', pattern: uri.fsPath }], document)) {
				void client.start();
			}
		}));
		await vscode.workspace.openTextDocument(uri);
		await started;
		await client.stop();
	});

	test('Start server on language feature', async () => {
		const client = createClient();
		assert.strictEqual(client.state, lsclient.State.Stopped);
		const started = checkServerStart(client, vscode.languages.registerDeclarationProvider(client.protocol2CodeConverter.asDocumentSelector(documentSelector), {
			provideDeclaration: async () => {
				await client.start();
				return undefined;
			}
		}));
		await vscode.commands.executeCommand('vscode.executeDeclarationProvider', uri, position);
		await started;
		await client.stop();
	});
});

suite('delayOpenNotifications', () => {
	let client: lsclient.LanguageClient;
	let middleware: lsclient.Middleware = {};

	suiteSetup(() => {
		middleware = {};
	});

	async function startClient(delayOpen: boolean, documentSelector: lsclient.DocumentSelector = [{ language: 'plaintext' }]): Promise<void> {
		const serverModule = path.join(__dirname, './servers/textSyncServer.js');
		const serverOptions: lsclient.ServerOptions = {
			run: { module: serverModule, transport: lsclient.TransportKind.ipc },
			debug: { module: serverModule, transport: lsclient.TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6014'] } }
		};

		const clientOptions: lsclient.LanguageClientOptions = {
			documentSelector,
			synchronize: {},
			initializationOptions: {},
			middleware,
			textSynchronization: {
				delayOpenNotifications: delayOpen
			}
		};
		(clientOptions as ({ $testMode?: boolean })).$testMode = true;

		client = new lsclient.LanguageClient('test svr', 'Test Language Server', serverOptions, clientOptions);
		await client.start();
	}

	const fakeDocument = {
		uri: 'untitled:test.txt',
		languageId: 'plaintext',
		version: 1,
		getText: () => 'original line1\noriginal line2\noriginal line3',
	} as any as vscode.TextDocument;

	function sendDidOpen(document: vscode.TextDocument) {
		return client.getFeature(lsclient.DidOpenTextDocumentNotification.method).getProvider(document)!.send(document);
	}

	function sendDidChange(event: vscode.TextDocumentChangeEvent) {
		return client.getFeature(lsclient.DidChangeTextDocumentNotification.method).getProvider(event.document)!.send(event);
	}

	function sendDidClose(document: vscode.TextDocument) {
		return client.getFeature(lsclient.DidCloseTextDocumentNotification.method).getProvider(document)!.send(document);
	}

	teardown(async () =>  client.stop());

	test('didOpen/didClose are not sent when delayOpenNotifications=true', async () => {
		await startClient(true);

		await sendDidOpen(fakeDocument);
		await sendDidClose(fakeDocument);

		// Ensure no notifications are send for the fake document.
		const notifications = await client.sendRequest(GetNotificationsRequest.type);
		const filtered = notifications.
			filter((n) => n.method === 'textDocument/didOpen' || n.method === 'textDocument/didClose').
			filter((n) => n.params?.textDocument.uri === fakeDocument.uri.toString());
		assert.deepStrictEqual(filtered, []);
	});

	test('didOpen/didClose are always sent when delayOpenNotifications=false', async () => {
		await startClient(false);

		await sendDidOpen(fakeDocument);
		await sendDidClose(fakeDocument);

		// Ensure both notifications are sent for the fake document.
		const notifications = await client.sendRequest(GetNotificationsRequest.type);
		const filtered = notifications.
			filter((n) => n.method === 'textDocument/didOpen' || n.method === 'textDocument/didClose').
			filter((n) => n.params?.textDocument.uri === fakeDocument.uri.toString());
		assert.deepStrictEqual(
			filtered.map((n) => n.method),
			[
				'textDocument/didOpen',
				'textDocument/didClose',
			],
		);
	});

	test('didOpen contains correct version/content for create+edit operation', async () => {
		// Fails due to
		// https://github.com/microsoft/vscode-languageserver-node/issues/1695
		await startClient(true);

		// Set up middleware to capture the (delayed) text document passed for
		// didOpen.
		let middlewareDidOpenTextDocument: vscode.TextDocument | undefined;
		middleware.didOpen = (document, next) => {
			middlewareDidOpenTextDocument = document;
			return next(document);
		};
		// Simulate did open
		await sendDidOpen(fakeDocument);

		// Modify the document and trigger change.
		const originalText = fakeDocument.getText();
		const updatedText = 'NEW CONTENT';
		(fakeDocument as any).version = 2;
		fakeDocument.getText = () => updatedText;
		await sendDidChange({
			document: fakeDocument,
			reason: undefined,
			contentChanges: [{
				range: new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0)),
				rangeOffset: 0,
				rangeLength: originalText.length,
				text: updatedText,
			}]
		});

		// Verify both notifications are as expected.
		const notifications = (await client.sendRequest(GetNotificationsRequest.type)).
			filter((n) => n.method === 'textDocument/didOpen' || n.method === 'textDocument/didChange').
			filter((n) => n.params?.textDocument.uri === fakeDocument.uri.toString());
		assert.equal(notifications.length, 2);
		const [openNotification, changeNotification] = notifications;

		assert.equal(openNotification.method, 'textDocument/didOpen');
		const openTextDoc = openNotification.params.textDocument as proto.TextDocumentItem;
		assert.equal(openTextDoc.version, 1);
		assert.equal(openTextDoc.text, originalText);

		assert.equal(changeNotification.method, 'textDocument/didChange');
		const changeTextDoc = changeNotification.params.textDocument as proto.VersionedTextDocumentIdentifier;
		assert.equal(changeTextDoc.version, 2);

		// Also verify the "VS Code" version of the TextDocument passed to the
		// middleware behaves as the original document would.
		const line3index = 2; // lines are 0-based
		const offsetOfLine3word = originalText.indexOf('line3');
		const lineOffsetOfLine3word = originalText.split('\n')[line3index].indexOf('line3');
		const textDoc = middlewareDidOpenTextDocument!;
		const positionOfLine3word = textDoc.positionAt(offsetOfLine3word);
		const rangeOfLine3word = textDoc.getWordRangeAtPosition(positionOfLine3word);
		assert.equal(positionOfLine3word.line, line3index);
		assert.equal(positionOfLine3word.character, lineOffsetOfLine3word);
		assert.equal(textDoc.lineAt(line3index).text, 'original line3');
		assert.equal(textDoc.getText(rangeOfLine3word), 'line3');
		assert.equal(textDoc.offsetAt(positionOfLine3word), offsetOfLine3word);
		assert.ok(textDoc.validatePosition(positionOfLine3word).isEqual(positionOfLine3word));
		assert.ok(textDoc.validateRange(rangeOfLine3word!).isEqual(rangeOfLine3word!));
	});

	test('hidden documents are opened at startup when delayOpenNotifications=false', async () => {
		const scheme = 'delayed-open-test';
		const contentProvider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
			provideTextDocumentContent: () => 'hidden document'
		});
		try {
			const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(`${scheme}:///hidden.txt`));
			assert.strictEqual(vscode.window.visibleTextEditors.some((editor) => editor.document === document), false);

			let didOpen = false;
			middleware.didOpen = (openedDocument, next) => {
				if (openedDocument === document) {
					didOpen = true;
				}
				return next(openedDocument);
			};

			await startClient(false, [{ scheme }]);
			assert.strictEqual(didOpen, true);
		} finally {
			contentProvider.dispose();
		}
	});

	for (const delayOpen of [true, false]) {
		test(`didOpen of a visible document is sent before requests when hidden documents are open at start (delayOpenNotifications=${delayOpen})`, async () => {
			// See https://github.com/microsoft/vscode-languageserver-node/issues/1868
			const scheme = `delayed-open-order-test-${delayOpen}`;
			const contentProvider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
				provideTextDocumentContent: (uri) => `content of ${uri.path}`
			});
			try {
				const hiddenCount = 30;
				for (let i = 0; i < hiddenCount; i++) {
					await vscode.workspace.openTextDocument(vscode.Uri.parse(`${scheme}:///hidden-${i}.txt`));
				}
				const visible = await vscode.workspace.openTextDocument(vscode.Uri.parse(`${scheme}:///visible.txt`));
				await vscode.window.showTextDocument(visible);

				await startClient(delayOpen, [{ scheme }]);
				// The server answers the request after it processed all messages that got sent before it.
				const notifications = await client.sendRequest(GetNotificationsRequest.type);
				const opened = notifications.filter((n) => n.method === 'textDocument/didOpen').map((n) => n.params.textDocument.uri);
				assert.ok(opened.includes(visible.uri.toString()), 'The request overtook the didOpen of the visible document.');
				assert.strictEqual(opened.length, hiddenCount + 1);
			} finally {
				await vscode.commands.executeCommand('workbench.action.closeAllEditors');
				contentProvider.dispose();
			}
		});
	}

	test('didClose and didOpen keep their order when the language mode of a document changes', async () => {
		// Changing the language mode closes the document and opens it again.
		const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: 'hello' });
		try {
			await vscode.window.showTextDocument(document);
			await startClient(true, [{ language: 'plaintext' }, { language: 'markdown' }]);
			await client.sendRequest(GetNotificationsRequest.type);

			const reopened = new Promise<void>((resolve) => {
				const listener = vscode.workspace.onDidOpenTextDocument((opened) => {
					if (opened.uri.toString() === document.uri.toString()) {
						listener.dispose();
						resolve();
					}
				});
			});
			await vscode.languages.setTextDocumentLanguage(document, 'markdown');
			await reopened;

			const notifications = (await client.sendRequest(GetNotificationsRequest.type))
				.filter((n) => n.params?.textDocument.uri === document.uri.toString())
				.map((n) => n.method === 'textDocument/didOpen' ? `didOpen(${n.params.textDocument.languageId})` : n.method);
			assert.deepStrictEqual(notifications, ['didOpen(plaintext)', 'textDocument/didClose', 'didOpen(markdown)']);
		} finally {
			await revertAllDirty();
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		}
	});
});
