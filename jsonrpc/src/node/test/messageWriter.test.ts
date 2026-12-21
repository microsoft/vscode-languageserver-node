/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import * as assert from 'assert';

import { WriteableStreamMessageWriter } from '../main';
import { Message, NotificationMessage } from '../../common/messages';

/**
 * A writable stream that fails on demand the way a pipe does when the other side is gone:
 * the stream emits its `error` event first and the pending write is rejected with the same
 * error right after.
 */
class FailingWritableStream {
	private errorListeners: ((error: any) => any)[] = [];
	private closeListeners: (() => any)[] = [];
	private pending: { reject: (error: any) => void } | undefined;
	private writeStarted: (() => void) | undefined;
	public readonly started: Promise<void>;

	public constructor() {
		this.started = new Promise<void>((resolve) => { this.writeStarted = resolve; });
	}

	public onError(listener: (error: any) => any): { dispose: () => any } {
		this.errorListeners.push(listener);
		return { dispose: () => { const index = this.errorListeners.indexOf(listener); if (index !== -1) { this.errorListeners.splice(index, 1); } } };
	}

	public onClose(listener: () => any): { dispose: () => any } {
		this.closeListeners.push(listener);
		return { dispose: () => { const index = this.closeListeners.indexOf(listener); if (index !== -1) { this.closeListeners.splice(index, 1); } } };
	}

	public write(_data: string | Uint8Array): Promise<void> {
		return new Promise<void>((_resolve, reject) => {
			this.pending = { reject };
			this.writeStarted?.();
			this.writeStarted = undefined;
		});
	}

	public end(): void {
		for (const listener of this.closeListeners) { listener(); }
	}

	/** The stream reports the failure first, then the write is rejected. */
	public fail(error: any): void {
		for (const listener of this.errorListeners) { listener(error); }
		this.pending?.reject(error);
		this.pending = undefined;
	}

	/** The write is rejected first and the stream reports the failure afterwards. */
	public async failRejectFirst(error: any): Promise<void> {
		const pending = this.pending;
		this.pending = undefined;
		pending?.reject(error);
		await new Promise((resolve) => setImmediate(resolve));
		for (const listener of this.errorListeners) { listener(error); }
	}
}

suite('WriteableStreamMessageWriter', () => {

	function notification(i: number): NotificationMessage {
		return { jsonrpc: '2.0', method: 'test/n', params: { i } };
	}

	test('a stream error during a write is reported once, with the message and a count', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors: { message: Message | undefined; count: number | undefined }[] = [];
		writer.onError(([_error, message, count]: [Error, Message | undefined, number | undefined]) => { errors.push({ message, count }); });

		const failed = new Error('write EPIPE');
		const written = writer.write(notification(1)).catch(() => {});
		await stream.started;
		stream.fail(failed);
		await written;

		assert.strictEqual(errors.length, 1, 'the same failure should not be reported twice');
		assert.notStrictEqual(errors[0].message, undefined, 'the report should name the message that failed');
		assert.strictEqual(errors[0].count, 1, 'the report should carry the error count');
	});

	test('a stream error that follows the rejected write is not reported twice', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors: { message: Message | undefined; count: number | undefined }[] = [];
		writer.onError(([_error, message, count]: [Error, Message | undefined, number | undefined]) => { errors.push({ message, count }); });

		// A Node writable can finish destroying asynchronously, so the write rejects before the
		// stream emits its error event.
		const failed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
		const written = writer.write(notification(1)).catch(() => {});
		await stream.started;
		await stream.failRejectFirst(failed);
		await written;

		assert.strictEqual(errors.length, 1, 'the same failure should not be reported twice');
		assert.notStrictEqual(errors[0].message, undefined, 'the report should name the message that failed');
		assert.strictEqual(errors[0].count, 1);
	});

	test('a stream error outside a write is still reported', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors: unknown[] = [];
		writer.onError(([error]: [Error, Message | undefined, number | undefined]) => { errors.push(error); });

		stream.fail(new Error('write EPIPE'));

		assert.strictEqual(errors.length, 1, 'an error with no write to report it should still be forwarded');
	});
});
