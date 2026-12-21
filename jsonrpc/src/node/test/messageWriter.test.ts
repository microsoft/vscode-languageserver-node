/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import * as assert from 'assert';

import { WriteableStreamMessageWriter } from '../main';
import { Message, NotificationMessage } from '../../common/messages';

/**
 * A writable stream that fails on demand the way a pipe does when the other side is gone.
 * Rejecting a write and emitting the stream's error are separate steps so a test can choose
 * the order, which is not fixed: a Node writable that destroys asynchronously can reject the
 * write first and emit the error afterwards, and with queued messages the event of an earlier
 * failure can arrive after a later write already failed.
 */
class FailingWritableStream {
	private errorListeners: ((error: any) => any)[] = [];
	private closeListeners: (() => any)[] = [];
	private pending: { resolve: () => void; reject: (error: any) => void } | undefined;
	private waiters: (() => void)[] = [];

	public onError(listener: (error: any) => any): { dispose: () => any } {
		this.errorListeners.push(listener);
		return { dispose: () => { const index = this.errorListeners.indexOf(listener); if (index !== -1) { this.errorListeners.splice(index, 1); } } };
	}

	public onClose(listener: () => any): { dispose: () => any } {
		this.closeListeners.push(listener);
		return { dispose: () => { const index = this.closeListeners.indexOf(listener); if (index !== -1) { this.closeListeners.splice(index, 1); } } };
	}

	public write(_data: string | Uint8Array): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			this.pending = { resolve, reject };
			const waiter = this.waiters.shift();
			waiter?.();
		});
	}

	public end(): void {
		for (const listener of this.closeListeners) { listener(); }
	}

	/** Resolves once a write has reached the stream. */
	public waitForWrite(): Promise<void> {
		if (this.pending !== undefined) {
			return Promise.resolve();
		}
		return new Promise<void>((resolve) => { this.waiters.push(resolve); });
	}

	/** Rejects the pending write without reporting the error on the stream. */
	public reject(error: any): void {
		const pending = this.pending;
		this.pending = undefined;
		pending?.reject(error);
	}

	/** Resolves the pending write without an error. */
	public succeed(): void {
		const pending = this.pending;
		this.pending = undefined;
		pending?.resolve();
	}

	/** Reports an error on the stream. */
	public emitError(error: any): void {
		for (const listener of this.errorListeners) { listener(error); }
	}
}

function pipeError(code: string): Error & { code: string } {
	return Object.assign(new Error(`write ${code}`), { code });
}

suite('WriteableStreamMessageWriter', () => {

	function notification(i: number): NotificationMessage {
		return { jsonrpc: '2.0', method: 'test/n', params: { i } };
	}

	function collect(writer: WriteableStreamMessageWriter): { message: Message | undefined; count: number | undefined }[] {
		const errors: { message: Message | undefined; count: number | undefined }[] = [];
		writer.onError(([_error, message, count]: [Error, Message | undefined, number | undefined]) => { errors.push({ message, count }); });
		return errors;
	}

	function assertReportedWithContext(errors: { message: Message | undefined; count: number | undefined }[]): void {
		for (const error of errors) {
			assert.notStrictEqual(error.message, undefined, 'every reported error should name the message it came from');
			assert.strictEqual(typeof error.count, 'number', 'every reported error should carry a count');
			assert.ok((error.count ?? 0) >= 1, 'the count should start at one');
		}
	}

	test('a stream error during a write is reported once, with the message and a count', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors = collect(writer);

		const failed = pipeError('EPIPE');
		const written = writer.write(notification(1)).catch(() => {});
		await stream.waitForWrite();
		stream.emitError(failed);
		stream.reject(failed);
		await written;

		assert.strictEqual(errors.length, 1, 'the same failure should not be reported twice');
		assertReportedWithContext(errors);
		assert.strictEqual(errors[0].count, 1);
	});

	test('a stream error that follows the rejected write is not reported twice', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors = collect(writer);

		// A Node writable can finish destroying asynchronously, so the write rejects before the
		// stream emits its error event.
		const failed = pipeError('EPIPE');
		const written = writer.write(notification(1)).catch(() => {});
		await stream.waitForWrite();
		stream.reject(failed);
		await new Promise((resolve) => setImmediate(resolve));
		stream.emitError(failed);
		await written;

		assert.strictEqual(errors.length, 1, 'the same failure should not be reported twice');
		assertReportedWithContext(errors);
	});

	test('delayed events for two queued failures are both matched to the write that reported them', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors = collect(writer);

		const first = pipeError('EPIPE');
		const second = pipeError('ERR_STREAM_DESTROYED');
		const firstWrite = writer.write(notification(1)).catch(() => {});
		await stream.waitForWrite();
		stream.reject(first);
		const secondWrite = writer.write(notification(2)).catch(() => {});
		await stream.waitForWrite();
		stream.reject(second);
		await Promise.all([firstWrite, secondWrite]);
		// Both stream events arrive only after both writes have already reported their failure.
		stream.emitError(first);
		stream.emitError(second);

		assert.strictEqual(errors.length, 2, 'each failed write should be reported exactly once');
		assertReportedWithContext(errors);
	});

	test('a stream error during a write that succeeds is still reported', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors: unknown[] = [];
		writer.onError(([error]: [Error, Message | undefined, number | undefined]) => { errors.push(error); });

		const written = writer.write(notification(1));
		// A message is written as headers and then body, so the stream sees two writes.
		await stream.waitForWrite();
		// An error the stream reports on its own while the write is in flight, not the write's
		// own failure: both parts still succeed.
		stream.emitError(pipeError('ECONNRESET'));
		stream.succeed();
		await stream.waitForWrite();
		stream.succeed();
		await written;

		assert.strictEqual(errors.length, 1, 'an error that is not the write failure should not be dropped');
	});

	test('an error the write already accounted for does not swallow a later one', async () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors = collect(writer);

		// The event arrives first and the write reports the same failure afterwards.
		const failed = pipeError('EPIPE');
		const written = writer.write(notification(1)).catch(() => {});
		await stream.waitForWrite();
		stream.emitError(failed);
		stream.reject(failed);
		await written;
		assert.strictEqual(errors.length, 1);

		// A later, independent error with the same code must still be reported.
		stream.emitError(pipeError('EPIPE'));
		assert.strictEqual(errors.length, 2, 'the later error should be reported on its own');
	});

	test('a stream error outside a write is still reported', () => {
		const stream = new FailingWritableStream();
		const writer = new WriteableStreamMessageWriter(stream as any);
		const errors: unknown[] = [];
		writer.onError(([error]: [Error, Message | undefined, number | undefined]) => { errors.push(error); });

		stream.emitError(pipeError('EPIPE'));

		assert.strictEqual(errors.length, 1, 'an error with no write to report it should still be forwarded');
	});
});
