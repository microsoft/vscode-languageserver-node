/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import * as path from 'path';
import * as fs from 'fs';
import { spawnSync, fork, ChildProcess, SpawnSyncOptionsWithStringEncoding } from 'child_process';

/**
 * @deprecated Use the `vscode-uri` npm module which provides a more
 * complete implementation of handling VS Code URIs.
 */
export function uriToFilePath(uri: string): string | undefined {
	// Trim the characters url.parse trimmed (C0 controls, space, U+00A0,
	// U+FEFF) and convert backslashes, as url.parse and URL both do. URL
	// itself does not trim U+00A0 or U+FEFF, so normalize before parsing.
	const whitespace = /[\u0000-\u0020\u00a0\ufeff]/;
	let start = 0;
	let end = uri.length;
	while (start < end && whitespace.test(uri[start])) {
		start++;
	}
	while (end > start && whitespace.test(uri[end - 1])) {
		end--;
	}
	const normalized = uri.slice(start, end).replace(/\\/g, '/');
	let parsed: URL;
	try {
		parsed = new URL(normalized);
	} catch {
		return undefined;
	}
	if (parsed.protocol !== 'file:') {
		return undefined;
	}
	// URL.pathname resolves '..' before percent-decoding. Use the raw path so
	// segments are decoded before path.normalize, as url.parse did.
	const match = /^file:(?:\/\/([^/?#]*))?([^?#]*)/i.exec(normalized);
	// An authority with no path (e.g. file://localhost) implies the root path.
	const rawPath = match?.[2] || (match?.[1] ? '/' : undefined);
	if (!rawPath) {
		return undefined;
	}
	const segments = rawPath.split('/');
	for (let i = 0, len = segments.length; i < len; i++) {
		segments[i] = decodeURIComponent(segments[i]);
	}
	if (process.platform === 'win32' && segments.length > 1) {
		const first = segments[0];
		const second = segments[1];
		// Do we have a drive letter and we started with a / which is the
		// case if the first segement is empty (see split above)
		if (first.length === 0 && second.length > 1 && second[1] === ':') {
			// Remove first slash
			segments.shift();
		}
	}
	return path.normalize(segments.join('/'));
}

function isWindows(): boolean {
	return process.platform === 'win32';
}

export function resolve(moduleName: string, nodePath: string | undefined, cwd: string | undefined, tracer: (message: string, verbose?: string) => void): Promise<string> {
	interface Message {
		c: string;
		s?: boolean;
		a?: any;
		r?: any;
	}

	const nodePathKey: string = 'NODE_PATH';

	const app: string = [
		'var p = process;',
		'p.on(\'message\',function(m){',
		'if(m.c===\'e\'){',
		'p.exit(0);',
		'}',
		'else if(m.c===\'rs\'){',
		'try{',
		'var r=require.resolve(m.a);',
		'p.send({c:\'r\',s:true,r:r});',
		'}',
		'catch(err){',
		'p.send({c:\'r\',s:false});',
		'}',
		'}',
		'});'
	].join('');

	return new Promise<any>((resolve, reject) => {
		const env = process.env;
		const newEnv = Object.create(null);
		Object.keys(env).forEach(key => newEnv[key] = env[key]);

		if (nodePath && fs.existsSync(nodePath) /* see issue 545 */) {
			if (newEnv[nodePathKey]) {
				newEnv[nodePathKey] = nodePath + path.delimiter + newEnv[nodePathKey];
			} else {
				newEnv[nodePathKey] = nodePath;
			}
			if (tracer) {
				tracer(`NODE_PATH value is: ${newEnv[nodePathKey]}`);
			}
		}
		newEnv['ELECTRON_RUN_AS_NODE'] = '1';
		try {
			const cp: ChildProcess = fork('', [], <any>{
				cwd: cwd,
				env: newEnv,
				execArgv: ['-e', app]
			});
			if (cp.pid === void 0) {
				reject(new Error(`Starting process to resolve node module  ${moduleName} failed`));
				return;
			}
			cp.on('error', (error: any) => {
				reject(error);
			});
			cp.on('message', (message: Message) => {
				if (message.c === 'r') {
					cp.send({ c: 'e' });
					if (message.s) {
						resolve(message.r);
					} else {
						reject(new Error(`Failed to resolve module: ${moduleName}`));
					}
				}
			});
			const message: Message = {
				c: 'rs',
				a: moduleName
			};
			cp.send(message);
		} catch (error) {
			reject(error);
		}
	});

}

/**
 * Resolve the global npm package path.
 * @deprecated Since this depends on the used package manager and their version the best is that servers
 * implement this themselves since they know best what kind of package managers to support.
 * @param tracer the tracer to use
 */
export function resolveGlobalNodePath(tracer?: (message: string) => void): string | undefined {
	const env: typeof process.env = Object.create(null);
	Object.keys(process.env).forEach(key => env[key] = process.env[key]);
	env['NO_UPDATE_NOTIFIER'] = 'true';
	const options: SpawnSyncOptionsWithStringEncoding = {
		encoding: 'utf8',
		env
	};
	if (isWindows()) {
		options.shell = true;
	}

	const handler = () => {};
	try {
		process.on('SIGPIPE', handler);
		const stdout = (isWindows()
			? spawnSync('npm.cmd config get prefix', options)
			: spawnSync('npm', ['config', 'get', 'prefix'], options)
		).stdout;

		if (!stdout) {
			if (tracer) {
				tracer(`'npm config get prefix' didn't return a value.`);
			}
			return undefined;
		}
		const prefix = stdout.trim();
		if (tracer) {
			tracer(`'npm config get prefix' value is: ${prefix}`);
		}

		if (prefix.length > 0) {
			if (isWindows()) {
				return path.join(prefix, 'node_modules');
			} else {
				return path.join(prefix, 'lib', 'node_modules');
			}
		}
		return undefined;
	} catch (err) {
		return undefined;
	} finally {
		process.removeListener('SIGPIPE', handler);
	}
}

interface YarnJsonFormat {
	type: string;
	data: string;
}

/*
 * Resolve the global yarn pakage path.
 * @deprecated Since this depends on the used package manager and their version the best is that servers
 * implement this themselves since they know best what kind of package managers to support.
 * @param tracer the tracer to use
 */
export function resolveGlobalYarnPath(tracer?: (message: string) => void): string | undefined {
	const options: SpawnSyncOptionsWithStringEncoding = {
		encoding: 'utf8'
	};

	if (isWindows()) {
		options.shell = true;
	}

	const handler = () => {};
	try {
		process.on('SIGPIPE', handler);
		const results = isWindows()
			? spawnSync('yarn.cmd global dir --json', options)
			: spawnSync('yarn', ['global', 'dir', '--json'], options);

		const stdout = results.stdout;
		if (!stdout) {
			if (tracer) {
				tracer(`'yarn global dir' didn't return a value.`);
				if (results.stderr) {
					tracer(results.stderr);
				}
			}
			return undefined;
		}
		const lines = stdout.trim().split(/\r?\n/);
		for (const line of lines) {
			try {
				const yarn: YarnJsonFormat = JSON.parse(line);
				if (yarn.type === 'log') {
					return path.join(yarn.data, 'node_modules');
				}
			} catch (e) {
				// Do nothing. Ignore the line
			}
		}
		return undefined;
	} catch (err) {
		return undefined;
	} finally {
		process.removeListener('SIGPIPE', handler);
	}
}

export namespace FileSystem {

	let _isCaseSensitive: boolean | undefined = undefined;
	export function isCaseSensitive(): boolean {
		if (_isCaseSensitive !== void 0) {
			return _isCaseSensitive;
		}
		if (process.platform === 'win32') {
			_isCaseSensitive = false;
		} else {
			// convert current file name to upper case / lower case and check if file exists
			// (guards against cases when name is already all uppercase or lowercase)
			_isCaseSensitive = !fs.existsSync(__filename.toUpperCase()) || !fs.existsSync(__filename.toLowerCase());
		}
		return _isCaseSensitive;
	}

	export function isParent(parent: string, child: string): boolean {
		if (isCaseSensitive()) {
			return path.normalize(child).indexOf(path.normalize(parent)) === 0;
		} else {
			return path.normalize(child).toLowerCase().indexOf(path.normalize(parent).toLowerCase()) === 0;
		}
	}
}

export function resolveModulePath(workspaceRoot: string, moduleName: string, nodePath: string, tracer: (message: string, verbose?: string) => void): Promise<string> {
	if (nodePath) {
		if (!path.isAbsolute(nodePath)) {
			nodePath = path.join(workspaceRoot, nodePath);
		}

		return resolve(moduleName, nodePath, nodePath, tracer).then((value) => {
			if (FileSystem.isParent(nodePath, value)) {
				return value;
			} else {
				return Promise.reject<string>(new Error(`Failed to load ${moduleName} from node path location.`));
			}
		}).then<string, string>(undefined, (_error: any) => {
			return resolve(moduleName, resolveGlobalNodePath(tracer), workspaceRoot, tracer);
		});
	} else {
		return resolve(moduleName, resolveGlobalNodePath(tracer), workspaceRoot, tracer);
	}
}