/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import RAL from './ral';
import * as Is from './is';
import { Semaphore } from './semaphore';
import { Message } from './messages';
import { Event, Emitter } from './events';
import { ContentEncoder, ContentTypeEncoder } from './encoding';

const ContentLength: string = 'Content-Length: ';
const CRLF = '\r\n';

/**
 * Writes JSON-RPC messages to an underlying transport.
 */
export interface MessageWriter {
	/**
	 * Raised whenever an error occurs while writing a message.
	 */
	readonly onError: Event<[Error, Message | undefined, number | undefined]>;

	/**
	 * An event raised when the underlying transport has closed and writing is no longer possible.
	 */
	readonly onClose: Event<void>;

	/**
	 * Sends a JSON-RPC message.
	 * @param msg The JSON-RPC message to be sent.
	 * @description Implementations should guarantee messages are transmitted in the same order that they are received by this method.
	 */
	write(msg: Message): Promise<void>;

	/**
	 * Call when the connection using this message writer ends
	 * (e.g. MessageConnection.end() is called)
	 */
	end(): void;

	/** Releases resources incurred from writing or raising events. Does NOT close the underlying transport, if any. */
	dispose(): void;
}

export namespace MessageWriter {
	export function is(value: any): value is MessageWriter {
		const candidate: MessageWriter = value;
		return candidate && Is.func(candidate.dispose) && Is.func(candidate.onClose) &&
			Is.func(candidate.onError) && Is.func(candidate.write);
	}
}

export abstract class AbstractMessageWriter {

	private errorEmitter: Emitter<[Error, Message | undefined, number | undefined]>;
	private closeEmitter: Emitter<void>;

	constructor() {
		this.errorEmitter = new Emitter<[Error, Message, number]>();
		this.closeEmitter = new Emitter<void>();
	}

	public dispose(): void {
		this.errorEmitter.dispose();
		this.closeEmitter.dispose();
	}

	public get onError(): Event<[Error, Message | undefined, number | undefined]> {
		return this.errorEmitter.event;
	}

	protected fireError(error: any, message?: Message, count?: number): void {
		this.errorEmitter.fire([this.asError(error), message, count]);
	}

	public get onClose(): Event<void> {
		return this.closeEmitter.event;
	}

	protected fireClose(): void {
		this.closeEmitter.fire(undefined);
	}

	private asError(error: any): Error {
		if (error instanceof Error) {
			return error;
		} else {
			return new Error(`Writer received error. Reason: ${Is.string(error.message) ? error.message : 'unknown'}`);
		}
	}
}

export interface MessageWriterOptions {
	charset?: RAL.MessageBufferEncoding;
	contentEncoder?: ContentEncoder;
	contentTypeEncoder?: ContentTypeEncoder;
}

interface ResolvedMessageWriterOptions {
	charset: RAL.MessageBufferEncoding;
	contentEncoder?: ContentEncoder;
	contentTypeEncoder: ContentTypeEncoder;
}

namespace ResolvedMessageWriterOptions {
	export function fromOptions(options: RAL.MessageBufferEncoding | MessageWriterOptions | undefined): ResolvedMessageWriterOptions {
		if (options === undefined || typeof options === 'string') {
			return { charset: options ?? 'utf-8', contentTypeEncoder: RAL().applicationJson.encoder };
		} else {
			return { charset : options.charset ?? 'utf-8', contentEncoder : options.contentEncoder, contentTypeEncoder : options.contentTypeEncoder ?? RAL().applicationJson.encoder };
		}
	}
}

// How long a reported write failure is remembered in case its stream event is still on its way.
const EVENT_WAIT_MS = 30_000;

// Node reports the failure of a write on the stream and on the write callback. The stream may
// hand over the same Error instance or a new one with the same code, so both are recognised.
function isSameFailure(reported: any, error: any): boolean {
	if (reported === error) {
		return true;
	}
	const reportedCode = reported?.code;
	return typeof reportedCode === 'string' && reportedCode === error?.code;
}

export class WriteableStreamMessageWriter extends AbstractMessageWriter implements MessageWriter {

	private writable: RAL.WritableStream;
	private options: ResolvedMessageWriterOptions;
	private errorCount: number;
	private inFlightWrites: number;
	private bufferedStreamErrors: any[];
	private failuresAwaitingEvent: { error: any; at: number }[];
	private writeSemaphore: Semaphore<void>;

	public constructor(writable: RAL.WritableStream, options?: RAL.MessageBufferEncoding | MessageWriterOptions) {
		super();
		this.writable = writable;
		this.options = ResolvedMessageWriterOptions.fromOptions(options);
		this.errorCount = 0;
		this.inFlightWrites = 0;
		this.bufferedStreamErrors = [];
		this.failuresAwaitingEvent = [];
		this.writeSemaphore = new Semaphore(1);
		this.writable.onError((error: any) => {
			// Node reports the failure of a write on the stream and on the write callback. The
			// report without a message and count makes the default error handler answer with
			// Shutdown, so the stream event is not forwarded when the write reports the same
			// failure. The order is not fixed: the event can arrive before the write is rejected
			// or after it, and an event can belong to no write at all.
			// See https://github.com/microsoft/vscode-languageserver-node/issues/1919
			if (this.inFlightWrites > 0) {
				// Held until the write settles: it is either that write's failure, which the write
				// reports itself, or an independent error that still has to be forwarded.
				this.bufferedStreamErrors.push(error);
				return;
			}
			if (this.consumeFailureAwaitingEvent(error)) {
				return;
			}
			this.fireError(error);
		});
		this.writable.onClose(() => this.fireClose());
	}

	public async write(msg: Message): Promise<void> {
		return this.writeSemaphore.lock(async () => {
			const payload = this.options.contentTypeEncoder.encode(msg, this.options).then((buffer) => {
				if (this.options.contentEncoder !== undefined) {
					return this.options.contentEncoder.encode(buffer);
				} else {
					return buffer;
				}
			});
			return payload.then((buffer) => {
				const headers: string[] = [];
				headers.push(ContentLength, buffer.byteLength.toString(), CRLF);
				headers.push(CRLF);
				return this.doWrite(msg, headers, buffer);
			}, (error) => {
				this.fireError(error);
				throw error;
			});
		});
	}

	private async doWrite(msg: Message, headers: string[], data: Uint8Array): Promise<void> {
		this.inFlightWrites++;
		try {
			await this.writable.write(headers.join(''), 'ascii');
			return await this.writable.write(data);
		} catch (error) {
			this.handleError(error, msg);
			return Promise.reject(error);
		} finally {
			this.settleWrite();
		}
	}

	private settleWrite(): void {
		this.inFlightWrites--;
		if (this.inFlightWrites > 0) {
			return;
		}
		const buffered = this.bufferedStreamErrors;
		this.bufferedStreamErrors = [];
		const now = Date.now();
		for (const error of buffered) {
			// An event that belongs to a failure the write already reported is dropped; anything
			// else arrived during the write but was not its failure, so it is forwarded.
			if (!this.consumeFailureAwaitingEvent(error)) {
				this.fireError(error);
			}
		}
		// A stream that never emits the matching event must not keep a failure forever.
		this.failuresAwaitingEvent = this.failuresAwaitingEvent.filter((failure) => now - failure.at < EVENT_WAIT_MS);
	}

	private consumeFailureAwaitingEvent(error: any): boolean {
		const index = this.failuresAwaitingEvent.findIndex((failure) => isSameFailure(failure.error, error));
		if (index === -1) {
			return false;
		}
		this.failuresAwaitingEvent.splice(index, 1);
		return true;
	}

	private handleError(error: any, msg: Message): void {
		this.errorCount++;
		// The stream may already have reported this failure while the write was in flight.
		const buffered = this.bufferedStreamErrors.findIndex((event) => isSameFailure(event, error));
		if (buffered !== -1) {
			this.bufferedStreamErrors.splice(buffered, 1);
		} else {
			this.failuresAwaitingEvent.push({ error, at: Date.now() });
		}
		this.fireError(error, msg, this.errorCount);
	}

	public end(): void {
		this.writable.end();
	}
}
