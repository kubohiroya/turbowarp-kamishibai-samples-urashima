# 浦島太郎（DSL 4.0）

TurboWarp紙芝居 4.0版の共通台本、場面別YAML、素材、ブロック台本の生成設定を含むワークスペースパッケージです。
`urashima.k4.yml` が入口で、`project.source.json` が台本グラフを指定します。
正本はこのYAMLだけです。`urashima-4.0.sb3` はYAMLをそのまま埋め込み、台本ブロックとして表示します。YAMLとブロックは同じ文書の2つの表示で、ブロックから読み戻したYAMLが正本とバイト単位で一致することを生成のたびに確かめます。
画像と音は `project-assets-dsl4.yml` でコスチューム・背景・音として作品に入れ、台本の `assets-*.k4.yml` から名前で参照します。
Appの版はカタログの `app-release.json` に従い、SB3とWeb版の成果物は各ロックに照合します。`urashima-blocks-4.0.sb3` は以前のURLを残すための同じ内容のファイルです。

カタログのルートで `pnpm sb3:fetch` して、同じ公開版のApp CLIとともに `pnpm --filter turbowarp-kamishibai-samples-urashima-4 build` を実行します。
4.0版は[従来の作品ページ](https://kubohiroya.github.io/turbowarp-kamishibai-samples/stories/urashima/#dsl4)で配布します。
素材とランタイムのライセンスについては [LICENSES.md](LICENSES.md) を参照してください。

このコマンドは `.tmp/work-packages/urashima-4/` に生成し、公開ファイルを書き換えません。
