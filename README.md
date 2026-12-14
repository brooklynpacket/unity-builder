# Unity - Builder

## BrooklynPacket fork

This action is a thin wrapper that downloads and runs the game-ci CLI. Our build changes (the
default build script's Android Build Profile and Addressables fixes, and installing macOS modules
into an existing Editor) live in our CLI fork, [brooklynpacket/game-ci-cli](https://github.com/brooklynpacket/game-ci-cli),
on its `brooklynpacket/builder` branch. The `cliRepo` input defaults to that fork. Pin `cliVersion` to one of its
release tags.

mkdir -p ~/.config/husky && echo 'export PATH="$HOME/.local/share/mise/shims:$PATH"' >> ~/.config/husky/init.sh

PRs in both repos target `brooklynpacket/builder`. `main` mirrors upstream only.

To update this action (tools come from `mise.toml`: `mise install`):

- `mise exec -- yarn install` to update packages
- `mise exec -- yarn lint`, `yarn typecheck` and `yarn test` to check changes
- `mise exec -- yarn build` to regenerate `dist/index.js` and `dist/index.js.map`, which must be committed
- mise exec -- yarn test:ci to test 

(Not affiliated with Unity Technologies)

GitHub Action to
[build Unity projects](https://github.com/marketplace/actions/unity-builder)
for different platforms.

Part of the <a href="https://game.ci">GameCI</a> open source project.
<br />
<br />

[![Builds - Ubuntu](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-ubuntu.yml/badge.svg)](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-ubuntu.yml)
[![Builds - Windows](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-windows.yml/badge.svg)](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-windows.yml)
[![Builds - MacOS](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-mac.yml/badge.svg)](https://github.com/game-ci/unity-builder/actions/workflows/build-tests-mac.yml)
[![codecov - test coverage](https://codecov.io/gh/game-ci/unity-builder/branch/master/graph/badge.svg)](https://codecov.io/gh/game-ci/unity-builder)
<br />
<br />

## How to use

Find the
[docs](https://game.ci/docs/github/builder)
on the GameCI
[documentation website](https://game.ci/docs).

## Related actions

Visit the
GameCI <a href="https://github.com/game-ci/unity-actions">Unity Actions</a>
status repository for related Actions.

## Community

Feel free to join us on
<a href="http://game.ci/discord"><img height="30" src="media/Discord-Logo.svg" alt="Discord" /></a>
and engage with the community.

## Contributing

To help improve the documentation, please find the docs [repository](https://github.com/game-ci/documentation).

To contribute to Unity Builder, kindly read the [contribution guide](./CONTRIBUTING.md).

## Support us

GameCI is free for everyone forever.

You can support us at [OpenCollective](https://opencollective.com/game-ci).

## Licence

This repository is [MIT](./LICENSE) licensed.

This includes all contributions from the community.
