const { BrowserWindow } = require("electron");
const { parseMercariPriceText } = require("./pricing");

// 메루카리 상품 페이지는 로그인 없이 열린다. 다만 화면을 JS로 그리는 페이지라
// 로드 직후엔 제목/가격이 아직 없을 수 있어서, 나타날 때까지 잠깐씩 기다리며 읽는다.
// 재고 등록(main.js)과 관심상품 할인 감시(wishlist-watch.js)가 같이 쓴다.
async function fetchMercariItem(mercariUrl) {
  const win = new BrowserWindow({ show: false });
  try {
    await win.loadURL(mercariUrl);
    for (let attempt = 0; attempt < 20; attempt++) {
      const info = await win.webContents.executeJavaScript(`(() => {
        // 일반 상품은 price, 메루카리 Shops 상품은 product-price
        const priceEl = document.querySelector('[data-testid="price"]')
          || document.querySelector('[data-testid="product-price"]')
          || document.querySelector('[data-testid="converted-currency-section"]');
        return {
          // 판매자가 지운 상품은 "削除されています" 또는 "ページが見つかりませんでした" 화면이 뜬다(실제 페이지 확인함).
          deleted: /該当する商品は削除されています|ページが見つかりませんでした/.test(document.body?.innerText || ''),
          title: document.querySelector('h1')?.innerText?.trim() || null,
          // 가격 칸이 아직 안 떴으면 비워 두고 다시 읽는다. 본문 전체에서 찾으면 설명글의
          // "〜¥4,999：500円引" 같은 숫자를 가격으로 잘못 읽어 가짜 할인 알림이 반복된다.
          priceText: priceEl?.innerText || '',
          imageUrl: document.querySelector('meta[property="og:image"]')?.content || null,
          // 판매자가 고른 브랜드 태그(商品の情報 > ブランド). 링크가 /search?brand_id=… 이다(실제 페이지 확인함). 없으면 "".
          brand: document.querySelector('a[href^="/search?brand_id="]')?.innerText?.trim() || '',
          // Shops 상품은 売り切れ 라벨 대신 out-of-stock 표시가 붙는다(실제 페이지 확인함).
          soldOut: !!document.querySelector('[data-testid="image-0"][aria-label="売り切れ"]')
            || !!document.querySelector('[data-testid="out-of-stock"], [data-testid="out-of-stock-sticker-0"]')
            || /売り切れ|在庫なし/.test(document.querySelector('[data-testid="product-title-section"]')?.parentElement?.innerText || ''),
        };
      })()`);
      if (info.deleted) return { deleted: true };
      const jpyPrice = parseMercariPriceText(info.priceText);
      if (info.title && jpyPrice != null) {
        // 팔린 상품은 첫 번째 상품 사진에 aria-label="売り切れ" 스티커가 붙는다(실제 페이지 확인함).
        return { title: info.title, jpyPrice, imageUrl: info.imageUrl, soldOut: info.soldOut, brand: info.brand };
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return null;
  } finally {
    win.destroy();
  }
}

module.exports = { fetchMercariItem };
