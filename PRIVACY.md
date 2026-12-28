# Quokkadown Privacy Policy

[中文](#quokkadown-隐私政策)

Effective date: 2026-12-28

Quokkadown is a browser extension for reading, editing and typesetting Markdown documents on your computer. It has no accounts, analytics or ads. The developer runs no servers and receives none of your data.

## Data stored on your computer

The following stays in your browser and is used only to make the extension work:

- Settings such as theme, font size and translation options.
- Recently opened files and folders: names, locations and the access you granted. At most 30 recent files are kept.
- Unsaved changes (drafts) and generated translations.
- Which online translation services you agreed to send text to.
- API keys you enter for translation services. They are encrypted before being stored. You can also choose to forget them when the browser closes, in which case they are never written to disk.

## When data leaves your computer

1. **When you use an online translation service.** The default is the browser's built-in translator, which works on your device. Only if you select and configure one of the services below, and then translate or test the connection, is data sent directly to that service over an encrypted connection. Local or private network addresses you enter may be unencrypted. Before text goes to a service for the first time, Quokkadown names the service and asks for your consent. You can withdraw it in the translation window. A model running on this computer is not asked about.
   - Google Cloud Translation: the text to translate and your API key.
   - Youdao: the text to translate, your app ID, a signature computed from your app secret, and any glossary ID you entered.
   - The LLM endpoint you enter: the text to translate, document title, section names, surrounding text, the outline and excerpts, relevant glossary terms, and your API key.

   If you set text selection to translate instantly, selecting text triggers a translation. How a service handles this data is governed by its own privacy policy.
2. **When a document references images on the web.** The site hosting the image receives a request and can see your IP address. You can turn off web images in Settings.
3. **When you first use the built-in translator.** The browser downloads a language pack.

The developer does not sell or share your data, or use it for advertising, credit decisions or anything unrelated to the features above.

## Permissions

- Storage: saves settings and encrypted keys.
- Local files (`file:///*`): opens and renders your Markdown files and their images. You must turn this on yourself. Files are written only when you save, and only those you have authorized.
- Website access (optional): connects to the translation service you choose. It is requested when needed, for that address only.

## Viewing and deleting data

- You can clear keys in the translation settings, remove recent files and folders on the home page, and discard drafts at any time.
- Removing a file from the recent list does not delete its draft or translation. Removing the extension deletes everything it stored and does not affect your documents.
- Website access can be revoked on the browser's extension details page.

## Changes and contact

Changes will be posted on this page with a new effective date. For questions, open an issue on [GitHub Issues](https://github.com/loorr/quokkadown-markdown/issues). Issues are public, so do not include keys or private documents.

Quokkadown's use of information received through browser APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

---

## Quokkadown 隐私政策

生效日期：2026-12-28

Quokkadown 是在你的电脑上阅读、编辑和排版 Markdown 文档的浏览器扩展。它没有账号，没有统计和广告，开发者没有服务器，也收不到你的任何数据。

### 存在你电脑上的数据

以下内容只保存在你的浏览器里，用来让功能正常工作：

- 设置，例如主题、字号和翻译选项。
- 最近打开的文件和文件夹：名称、位置，以及你授予的访问许可。最近文件最多保留 30 条。
- 没有保存的修改（草稿）和已经生成的译文。
- 你同意过把正文发送给哪些在线翻译服务。
- 你填写的翻译服务密钥。密钥加密后保存；也可以选择“关闭浏览器后忘掉密钥”，这样不会写入磁盘。

### 什么时候会有数据离开你的电脑

1. **你主动使用在线翻译时。** 默认使用浏览器自带的翻译，正文在本机处理。只有你自己选择并配置了下面的服务，并且使用翻译或测试连接时，数据才会通过加密连接直接发给它；你填写的本机或内网地址可以不加密。正文第一次发给某个服务之前，Quokkadown 会说明发给谁，并征得你的同意；可以在翻译窗口里撤回。在这台电脑上运行的模型不会询问。
   - 谷歌云翻译：要翻译的文字、你的 API 密钥。
   - 有道智云：要翻译的文字、你的应用 ID、用应用密钥算出的签名、你填写的术语表 ID。
   - 你填写的大模型接口：要翻译的文字、文档标题、章节名、前后文、目录和部分节选、相关术语、你的 API 密钥。

   如果把“选中文字后”设为“直接翻译”，选中文字就会触发翻译。对方如何处理这些数据，由该服务自己的隐私政策决定。
2. **文档里引用了网络图片时。** 图片所在的网站会收到请求，并能看到你的 IP 地址。可以在设置里关闭“显示网络图片”。
3. **第一次使用浏览器自带的翻译时。** 浏览器会自行下载语言包。

开发者不出售、不共享你的数据，也不把它用于广告、信用评估或任何与上述功能无关的用途。

### 权限的用途

- 存储：保存设置和加密后的密钥。
- 本地文件（`file:///*`）：打开并排版你的 Markdown 文件和其中的图片。需要你亲手打开开关。只有在你保存时，才会写入你授权的文件。
- 网站访问（可选）：连接你选择的翻译服务。使用时才会询问，并且只申请那一个网址。

### 查看和删除数据

- 可以随时在翻译设置里清空密钥，在主页移除最近文件和文件夹，或者丢弃草稿。
- 从最近列表移除文件，不会同时删除它的草稿和译文。移除扩展会删除它保存的全部数据，不影响你的文档。
- 网站访问许可可以在浏览器的扩展详情页里收回。

### 政策更新与联系方式

政策有变化时会更新本页和生效日期。有问题请在 [GitHub Issues](https://github.com/loorr/quokkadown-markdown/issues) 提出，那里的内容是公开的，请不要写入密钥或私人文档。

Quokkadown 对通过浏览器接口获得的信息的使用，遵守 Chrome 应用商店用户数据政策，包括其中的有限使用（Limited Use）要求。
