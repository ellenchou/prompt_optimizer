# Prompt Optimizer

English | [中文](README.zh.md)

Prompt Optimizer is an autonomous prompt-optimization project built on the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) source baseline.

The project retains the Harness architecture where **everything is a plugin** and uses [Cordis](https://github.com/cordiverse/cordis). The [architecture decision](ADR/0001-harness-native-autonomous-prompt-optimization.md) defines the autonomous-agent responsibilities, deterministic controls, repository independence, and implementation stages.

## Developer preview

Prompt Optimizer and its DeepSeek Harness baseline are currently in _developer preview_ and are iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

## Run

### Run from `npm`

Install `Node.js`, then run:

```sh
npx @deepseek-ai/dsh web
```

The command starts the Web UI, served at `http://127.0.0.1:3080` by default. See [Web UI guide](docs/user/guide/index.md).

### Run from source

To run from a repository checkout:

```sh
git clone https://github.com/ellenchou/prompt_optimizer.git
cd prompt_optimizer
pnpm install
pnpm run build
pnpm dsh web
```

## Community and support

- Feel free to submit feedback or bug reports through [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions).
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.
- Join <a href="https://discord.gg/Ycq5dCaS4">DeepSeek Harness Discord community</a>.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

For agents, follow [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
