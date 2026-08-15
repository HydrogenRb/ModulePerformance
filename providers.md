# PulseBench 提供商配置

<!--
保存此文件后刷新网页。页面打开时会自动读取所有 enabled: true 的配置并测试。
每个二级标题代表一个独立 URL；标题会作为历史记录中的提供商名称。
models 可填 auto（通过 /models 自动发现），也可用英文或中文逗号填写多个模型 ID。
复制下面的区块即可一次配置更多 URL。请为不同 URL 使用不同标题，方便历史对比。
-->

auto_test: true
repetitions: 1
max_tokens: 800
timeout_seconds: 180

## 示例提供商 A

enabled: false
url: https://api.example.com/v1
api_key: 请替换为你的_API_Key
models: auto

## 示例提供商 B

enabled: false
url: http://127.0.0.1:11434/v1
api_key:
models: qwen3-coder, deepseek-coder
