import { Controller, Get, Header } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const ZALO_LINK_PAGE = 'https://api.lens.githot.io.vn/v1/public/zalo-link';
/** The ticket travels in the fragment, so no server or log ever sees it in a URL. */
const SCRIPT = `(function(){var t=/^#([a-f0-9]{32})$/.exec(location.hash),a=document.getElementById('open');
if(!t){a.remove();document.getElementById('text').textContent='Link này không đúng. Hãy nhắn lại cho bot để nhận link mới.';return;}
a.href='githotlens://zalo-link?t='+t[1];location.href=a.href;})();`;
const HTML = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Kết nối Zalo với Githot Lens</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff9f5;color:#262322;font:17px/1.5 system-ui,sans-serif}
main{max-width:340px;padding:24px;text-align:center}h1{font-size:23px;line-height:1.3;margin:0 0 12px}p{margin:0 0 20px}
a{display:block;padding:15px 20px;border-radius:26px;background:#a4450c;color:#fff;font-weight:700;text-decoration:none}small{display:block;margin-top:20px;color:#5f5550}
</style></head><body><main><h1>Kết nối Zalo với Githot Lens</h1><p id="text">Bấm nút dưới đây để mở app và xác nhận.</p><a id="open" href="githotlens://">Mở Githot Lens</a>
<small>App không mở? Hãy chọn mở trang này bằng trình duyệt của điện thoại. Cần cài sẵn Githot Lens trên máy này.</small></main><script>${SCRIPT}</script></body></html>`;
const HASH = createHash('sha256').update(SCRIPT).digest('base64');

/** Static page that hands the one-time link from a Zalo message over to the app. */
@Controller('public')
export class ZaloLinkPageController {
  @Get('zalo-link')
  @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff') @Header('Referrer-Policy', 'no-referrer')
  @Header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${HASH}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
  page() { return HTML; }
}
