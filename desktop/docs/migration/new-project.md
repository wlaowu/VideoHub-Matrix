# 新项目初始化清单

1. 把源码复制到独立根目录，不带 target、node_modules 和旧测试结果。
2. 修改 package.json 的 name/version 和 Rust package 名称，更新锁文件及 EXE 命令引用。
3. 修改 tauri.conf.json 的 productName、identifier、version、窗口 title；应用 ID 决定独立数据目录。
4. 修改 single_instance.rs 的互斥量及窗口属性两个标识；测试两个不同产品可以同时运行。
5. 替换 icons/source.svg 与输出图标，不使用来源项目商标。
6. 修改 App 的品牌和版本展示；版本字段后续应收敛为统一产品来源。
7. 若调整 5197 端口，同步 Vite、Tauri devUrl/devCsp、启动预检与 Playwright。
8. 更新 README、AGENTS、产品目标、项目台账；新项目自建 Git 仓库，不携带来源项目历史。
9. 明确账号、数据存储、安装器和升级需求；尚未确定的内容记录待决策。
10. 执行开发文档的检查，并实际启动开发窗口、保存重开、重复启动、检查原生关闭。

仅更改应用 ID 不会自动迁移旧数据。新产品从独立目录开始，不能把 VideoBuddy 的私有配置和凭据复制过来。
