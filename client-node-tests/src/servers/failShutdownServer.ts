/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { createConnection, Connection, InitializeParams, ResponseError, ErrorCodes } from 'vscode-languageserver/node';
const connection: Connection = createConnection();
connection.onInitialize((_params: InitializeParams): any => {
	return { capabilities: {} };
});
connection.onRequest('test/pending', () => {
	void connection.sendNotification('test/pendingReceived');
	return new Promise(() => {});
});
connection.onShutdown(() => {
	throw new ResponseError(ErrorCodes.InternalError, 'shutdown failed');
});
connection.listen();
