# 部署说明

本项目是**纯静态文件**：没有构建步骤、没有运行时依赖、不需要 Node.js。把整个目录原样上传到任何静态托管即可。

## 部署前须知

1. **必须使用 HTTPS**。微信内置浏览器对非 HTTPS 页面有安全提示，且 `navigator.share`、剪贴板等能力只在安全上下文可用。
2. **分享二维码要求页面通过公网地址打开**。二维码里放的是「当前页面地址 + 分享参数」：
   - 双击 `index.html`（`file://`）或用 `localhost` / 局域网 IP 打开时，手机和微信都访问不到，
     分享面板会直接提示原因并**不生成二维码**（避免给你一个扫了打不开的码）。
   - 正确做法：部署后用公网 HTTPS 网址打开本页再分享；或者在 `js/config.js` 的 `siteUrl` 填上公网地址，
     这样即使本地打开也能生成正确的二维码。
3. **保持目录结构不变**（`index.html`、`css/`、`js/`、`assets/`）。所有引用都是相对路径，可以部署在任意子目录，例如 `https://example.com/christmas/`。
4. **不要用服务器端重写**。分享状态放在 `#hash` 里，不需要任何路由规则。
5. 服务器需要正确返回 `.js` 的 MIME 类型（`application/javascript` 或 `text/javascript`），否则老内核会拒绝执行脚本。

## 方式一：GitHub Pages

```bash
# 在项目目录内
git init
git add .
git commit -m "星河圣诞树"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

然后在仓库 **Settings → Pages** 中选择 **Deploy from a branch**，分支选 `main`、目录选 `/ (root)`，保存后等待一两分钟。

访问地址为 `https://<你的用户名>.github.io/<仓库名>/`。仓库里已带 `.nojekyll`，无需额外配置。

> GitHub Pages 在中国大陆的访问速度不稳定；如果主要面向微信用户，建议使用国内对象存储或 CDN。

## 方式二：Vercel / Netlify / Cloudflare Pages

- **Vercel**：安装 CLI 后执行 `npx vercel --prod`；或在网页端导入仓库，Framework Preset 选 `Other`，Build Command 留空，Output Directory 填 `.`。
- **Netlify**：把整个目录拖进 <https://app.netlify.com/drop>，或 `npx netlify-cli deploy --prod --dir .`。
- **Cloudflare Pages**：连接仓库，构建命令留空，构建输出目录填 `/`。

三者都会自动启用 gzip / brotli 压缩与 HTTPS，无需额外配置。

## 方式三：对象存储 + CDN（推荐面向微信用户）

以腾讯云 COS 为例：

1. 创建存储桶，访问权限设为「公有读私有写」。
2. 上传目录内所有文件（保持 `css/`、`js/`、`assets/` 的层级）。
3. 在「域名与传输管理」里开启默认 CDN 加速，并绑定自己的 HTTPS 域名。
4. 确认 `Content-Type` 正确：`.js` → `application/javascript`，`.css` → `text/css`，`.jpg` → `image/jpeg`，`.svg` → `image/svg+xml`。

阿里云 OSS、七牛云同理。若使用「静态网站托管」功能，把 `index.html` 设为默认首页即可。

## 方式四：Nginx 自建

```nginx
server {
    listen 443 ssl http2;
    server_name example.com;

    root /var/www/christmas-tree;
    index index.html;

    ssl_certificate     /etc/nginx/cert/fullchain.pem;
    ssl_certificate_key /etc/nginx/cert/privkey.pem;

    # 开启压缩（首屏资源 gzip 后约 82 KB）
    gzip on;
    gzip_min_length 1024;
    gzip_types text/html text/css application/javascript image/svg+xml;

    # 带指纹的文件可长期缓存；本项目文件名固定，建议短缓存 + 协商缓存
    location ~* \.(js|css|jpg|svg)$ {
        add_header Cache-Control "public, max-age=3600, must-revalidate";
    }
    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

改完执行 `nginx -t && nginx -s reload`。

## 部署期配置（`js/config.js`）

直接编辑 `js/config.js`，无需构建：

| 字段 | 说明 |
| --- | --- |
| `siteUrl` | 站点公开地址（如 `https://example.com/christmas/`）。留空则自动使用当前页面地址。用于生成二维码与分享链接 |
| `shareTitle` / `shareDesc` | 分享文案，用于分享面板、海报与系统分享 |
| `shareImage` | 分享缩略图路径，默认 `assets/share-cover.jpg` |
| `defaultTheme` | 默认主题：`violetNebula`（紫罗兰星云）/ `pinkGold`（粉金星河）/ `auroraIce`（冰蓝极光） |
| `defaultGreeting` / `defaultBlessing` | 默认标题与祝福语（每行一句） |
| `quality` | 默认画质：`high`（精细，默认）/ `auto` / `low` / `medium` |
| `settingsVersion` | 改过默认值后 +1，老用户浏览器里保存的旧画质偏好会被新默认值覆盖 |
| `debug` | 是否默认显示性能信息面板 |

如果填了 `siteUrl`，页面会自动把 `og:image` 改成绝对地址，微信抓取分享缩略图更可靠。

## 微信相关注意事项

- **域名白名单**：本项目没有接入微信 JS-SDK，因此**不需要**配置「业务域名」「JS 接口安全域名」或任何白名单，
  微信内置浏览器可以直接打开任意公网 HTTPS 链接。
  但要注意：微信会拦截被投诉/被封禁的域名，如果扫码后提示「已停止访问该网页」，那是域名层面的拦截，
  与页面代码无关 —— 换一个域名或申诉即可。
- **二维码地址**：二维码里必须是公网 HTTPS 地址（见上文第 2 条）。本地文件、本机地址、局域网地址都无法在微信里打开。
- **分享方式**：微信内点击「一键分享给微信好友」会弹出「点击右上角 ···」引导浮层，这是纯静态部署下唯一可行的方式。
  如果确实需要自定义分享标题 / 描述 / 缩略图并直接调起分享面板，需要自建后端实现 JS-SDK 签名，本项目未包含该部分。
- **音频直链**：项目不自带任何音乐。若希望好友扫码后听到同一首音乐，请把音频放在允许跨域访问
  （`Access-Control-Allow-Origin: *`）的地址上，并在分享面板里使用「粘贴音频直链」；直链会写进分享链接。
- **本地文件选择**：微信 iOS 内置浏览器对音频文件的选择支持有限，建议引导用户使用音频直链。
- **分享缩略图**：微信服务端会抓取页面 `<title>` 与 `og:image`。部署后用微信打开一次并分享，确认标题与图片符合预期。

## 缓存与压缩建议

- 开启 gzip 或 brotli（首屏资源可从约 281 KB 降到约 82 KB）。
- `index.html` 建议 `no-cache`；`js/`、`css/`、`assets/` 建议 `max-age=3600` 并保留协商缓存，方便后续更新。
- 更新后如果用户看到旧版本，让其下拉刷新或清除微信缓存即可。

## 部署后验收清单

1. 用手机浏览器与微信「扫一扫」分别打开，确认首屏正常、树体完整、无黑屏。
2. 点击画布有星光；切换「星云散开」正常；「烟花秀」能完整播放。
3. 打开音乐面板：上传一个本地音频（或粘贴音频直链）后，播放 / 暂停、进度拖动、音量滑块都有反应。
4. 打开分享面板：确认**没有**出现「微信扫码打不开」的提示；二维码可用微信扫出并打开同一页面；海报能生成并长按保存。
5. 在「设置 → 性能信息」里确认首屏时间与交互延迟（真机数据才有参考意义）。
6. 编辑祝福语后刷新页面，内容仍在；分享链接发给好友后能正确显示主题与祝福。

## 常见问题

**微信里黑屏？** 说明该设备的 WebGL 不可用或被禁用。页面会显示提示文案；请确认微信版本较新，并在系统设置里开启硬件加速。

**分享面板提示「微信扫码打不开」？** 说明当前页面地址是本地文件 / 本机地址 / 局域网地址。
请用公网 HTTPS 网址打开本页，或在 `js/config.js` 的 `siteUrl` 填上公网地址。

**扫码后微信提示「已停止访问该网页」？** 这是微信对域名的拦截（被投诉或未备案的域名常见），与页面代码无关；换域名或向微信申诉。

**画面偏平、没有辉光？** 设备不支持半浮点渲染目标，程序已自动降级为 8 位渲染。可在「性能信息」里看到 `HDR 关`。

**上传的本地音乐好友听不到？** 本地文件只保存在本机。请改用「音频直链」，它会写进分享链接。

**二维码扫不出来？** 链接过长会让二维码变密。可缩短祝福语、标题，或把音频直链换成更短的地址。

**首屏慢于 2 秒？** 优先确认服务器已开启压缩与 HTTPS，并检查 `js/` 文件的 `Content-Type` 是否正确。
