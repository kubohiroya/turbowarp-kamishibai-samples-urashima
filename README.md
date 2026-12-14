# 浦島太郎

TurboWarp 紙芝居の作品ソース、ビルド、GitHub Pages の公開設定を管理します。

- [作品の公開ページ](https://kubohiroya.github.io/turbowarp-kamishibai-samples-urashima/)
- [移行元の Samples コミット](https://github.com/kubohiroya/turbowarp-kamishibai-samples/tree/d316974f90b6bb3e57e20b83cbf6abada5b0597c)
- [App 4.0.68 の公開版](https://github.com/kubohiroya/turbowarp-kamishibai-app/releases/tag/v4.0.68)

版をまたいで変わらない固定 URL として `/latest/` も公開します。`/latest/` は現行版の作品フォルダーの写しで、`/latest/urashima.sb3`、`/latest/urashima-4.0.sb3` と、その生成記録（lock・manifest）、記録が指す Web 版を同じ相対パスで置きます。`/latest/` を開くと作品ページへ移ります。ビルドは、生成記録の版とハッシュが `/latest/` の SB3 と Web 版に一致しないと失敗します。

## ローカルビルド

`.nvmrc` の Node.js と `package.json` の pnpm を使います。`app-release.json` が指すコミットで App をチェックアウトし、App で `pnpm install --frozen-lockfile` と `pnpm run build:lib` を実行します。

```sh
pnpm install --frozen-lockfile
pnpm fetch:inputs
TURBOWARP_KAMISHIBAI_APP_ROOT=/path/to/verified-app pnpm build
```

`dist/pages/` が公開成果物です。移行時の版付きパスは `site/publication.json` にあります。公開済みのパスを参照する利用者のため、新版に切り替えるときは旧版も配信します。
