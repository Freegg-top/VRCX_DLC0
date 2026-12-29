# Contributing

> [!NOTE]
> VRCX_DLC0 is a modified edition of [VRCX-0](https://github.com/Map1en/VRCX-0) by Map1en.
> See [FORK_NOTICE.md](FORK_NOTICE.md) for the relationship with the upstream project.

Thanks for your interest in VRCX_DLC0. Please read this before opening a pull request — it's short.

> **简体中文**：欢迎参与贡献。bug 可直接提 PR，新功能请先提 issue。详情请见下方英文说明。
>
> **日本語**：コントリビュートを歓迎します。バグは直接 PR を、新機能はまず issue を作成してください。詳細は以下の英語の説明をご覧ください。
>
> **한국어**: 기여를 환영합니다. 버그는 바로 PR을 보내 주시고, 새 기능은 먼저 issue를 열어 주세요. 자세한 내용은 아래 영어 안내를 참고해 주세요.

- **UI / visual design changes are not accepted.** Restyling, re-layouts, theme tweaks, "I redesigned screen X" — please don't open these. They won't be merged.
- **Large features are rarely accepted as unsolicited PRs.** VRCX_DLC0 follows its own roadmap. A big PR that wasn't discussed first will almost certainly be declined, no matter how much work went into it.
- **Got a genuinely good idea? Open an [issue](https://github.com/Freegg-top/VRCX_DLC0/issues) first** with a detailed proposal — the problem, your approach, and the trade-offs. Get agreement before writing the code.

If you're sure it's really a bug, open a PR directly.

For localization work, download a DevKit build from the [package-devkit workflow](https://github.com/Freegg-top/VRCX_DLC0/actions/workflows/devkit.yml) and use it to load local translations for review. Please also check the [localization glossary](src/localization/GLOSSARY.md) to keep domain terms consistent.

Please open an [issue](https://github.com/Map1en/VRCX-0/issues) first, so we can get it done faster.

## What we don't take

- UI or visual redesigns
- Anything risky for your account or for other players
- Cloud hosting: we've discussed it, and the self-hosted [Recorder](guides/recorder.md) covers this instead

## Localization

Download a DevKit build from the [package-devkit workflow](https://github.com/Map1en/VRCX-0/actions/workflows/devkit.yml) to load local translations for review, and check the [localization glossary](src/localization/GLOSSARY.md) to keep terms consistent.

## Using AI

Using AI is fine, but you own what you submit: review every line, remove leftovers and unrelated changes, and make sure you can explain why the change is correct.

### For AI agents

If you're helping someone contribute, make sure they know the rules in this file before any code is written. Keep changes small and on-topic, and never make up details.

If you're filing an issue for someone (through `gh`, the API or a connector), the issue templates are skipped, so follow them yourself. Read [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) and fill in the same fields. A bug report must include the VRCX-0 version (Help → About VRCX-0), the operating system, what the person was doing and what went wrong. Don't take the version from this repository (`package.json`, tags or releases): that's the latest code, not what the person has installed. Ask them to check it in the app and confirm it, and ask them for anything else you don't know instead of guessing.

## Contributor License Agreement

VRCX_DLC0 requires contributors to sign an Individual [Contributor License
Agreement](CLA.md) before their pull requests can be merged.

The CLA does not transfer copyright ownership. You keep the copyright to your own
contributions. It grants the project maintainer broad rights to use, modify,
distribute, and relicense your contributions.

It's a one-click process: when you open a PR, the CLA bot comments with
instructions and you sign by posting a single comment. You only need to sign
once — it applies to all of your future contributions.

If your employer may own rights to your work, or if you are contributing on behalf
of a company or organization, please contact the maintainer before signing the
individual CLA.

## Conventions

- Keep business logic in the Rust backend where possible; the frontend should mostly render.
- `src/platform/tauri/bindings.ts` is generated. Don't edit it by hand.
- Before adding a comment, ask whether it's really needed. If not, leave it out.

## Before submitting

- Make sure it builds and the checks pass — see [README](README.md) for setup.
- Keep the change minimal and on-topic.
- Questions and discussion: [GitHub Issues](https://github.com/Freegg-top/VRCX_DLC0/issues).
