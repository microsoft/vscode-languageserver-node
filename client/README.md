# VSCode Language Server - Client Module

[![NPM Version](https://img.shields.io/npm/v/vscode-languageclient.svg)](https://npmjs.org/package/vscode-languageclient)
[![NPM Downloads](https://img.shields.io/npm/dm/vscode-languageclient.svg)](https://npmjs.org/package/vscode-languageclient)
[![Build Status](https://dev.azure.com/ms/vscode-languageserver-node/_apis/build/status/microsoft.vscode-languageserver-node?branchName=main)](https://dev.azure.com/ms/vscode-languageserver-node/_build/latest?definitionId=439&branchName=main)

This npm module allows VSCode extensions to easily integrate language servers adhering to the [language server protocol](https://github.com/Microsoft/vscode-languageserver-protocol)

See [here](https://code.visualstudio.com/docs/extensions/example-language-server) for a detailed documentation on how to 
implement language servers for [VSCode](https://code.visualstudio.com/).

## Tracing language server traffic

Starting with `vscode-languageclient` 10, use the VS Code log level to turn on LSP tracing, even if your extension does not supply a custom output channel:

1. Open the **Output** panel and select the language client's channel. By default, this is the client's display name. If the extension supplies a separate `traceOutputChannel`, select that channel instead.
2. In the Output panel, choose **Set Log Level...** and select **Trace** for that channel.
3. Reproduce the language-server behavior and inspect the messages in the same channel. Set the channel back to its previous log level when you are done.

The log level determines whether tracing is on. If the extension exposes a `<clientId>.trace.server` setting, it still controls how much detail is shown. For example, `messages` shows the message flow, while `verbose` also includes message contents. To use a setting with a different name, set `traceConfigurationSection` in `LanguageClientOptions`. Review trace output for sensitive information before sharing it.

If your extension supplies `outputChannel` or `traceOutputChannel` in `LanguageClientOptions`, create the channel with `vscode.window.createOutputChannel(name, { log: true })` to get a `LogOutputChannel`. Extensions that let the client create the channel do not need to change their constructor code.

## History

For the history please see the [main repository](https://github.com/Microsoft/vscode-languageserver-node/blob/master/README.md)

## License
[MIT](https://github.com/Microsoft/vscode-languageserver-node/blob/master/License.txt)
