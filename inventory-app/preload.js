// inventory-app/preload.js
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("api", {
  openLogin: () => ipcRenderer.invoke("open-login"),
  checkLoginStatus: () => ipcRenderer.invoke("check-login-status"),
  fetchItem: (url) => ipcRenderer.invoke("fetch-item", url),
  saveItem: (data) => ipcRenderer.invoke("save-item", data),
  updateItem: (id, patch) => ipcRenderer.invoke("update-item", id, patch),
  updateLocalShipping: (id, localShippingJpy) =>
    ipcRenderer.invoke("update-local-shipping", id, localShippingJpy),
  deleteItem: (id) => ipcRenderer.invoke("delete-item", id),
  listItems: (opts) => ipcRenderer.invoke("list-items", opts),
  getDashboard: () => ipcRenderer.invoke("get-dashboard"),
  getMonthlyBreakdown: () => ipcRenderer.invoke("get-monthly-breakdown"),
  getSettings: () => ipcRenderer.invoke("get-settings"),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  onLoginSuccess: (callback) => ipcRenderer.on("login-success", () => callback()),
  onWishlistUpdated: (callback) => ipcRenderer.on("wishlist-updated", () => callback()),
  getShopStats: () => ipcRenderer.invoke("get-shop-stats"),
  getBrandMix: () => ipcRenderer.invoke("get-brand-mix"),
  getMonthlySales: () => ipcRenderer.invoke("get-monthly-sales"),
  getAlerts: () => ipcRenderer.invoke("get-alerts"),
  seenAges: (list) => ipcRenderer.invoke("seen-ages", list),
  ackDrop: (dropId) => ipcRenderer.invoke("ack-drop", dropId),
  getWishlist: () => ipcRenderer.invoke("get-wishlist"),
  addWishlistLink: (url, imageUrl) => ipcRenderer.invoke("add-wishlist-link", url, imageUrl),
  removeWishlistLink: (id) => ipcRenderer.invoke("remove-wishlist-link", id),
  getFilters: () => ipcRenderer.invoke("get-filters"),
  matchBrand: (input) => ipcRenderer.invoke("match-brand", input),
  saveFilters: (filters) => ipcRenderer.invoke("save-filters", filters),
  mercariSearch: (conditions) => ipcRenderer.invoke("mercari-search", conditions),
  searchBrands: (query) => ipcRenderer.invoke("search-brands", query),
  resolveBrands: (names) => ipcRenderer.invoke("resolve-brands", names),
  menCategories: () => ipcRenderer.invoke("men-categories"),
  ledgerImport: () => ipcRenderer.invoke("ledger-import"),
  ledgerExport: () => ipcRenderer.invoke("ledger-export"),
  ledgerStatement: (paths, opts) => ipcRenderer.invoke("ledger-statement", paths, opts),
  openFilesWindow: () => ipcRenderer.invoke("open-files-window"),
  onItemsChanged: (callback) => ipcRenderer.on("items-changed", () => callback()),
});

// 가계부(iframe) 저장소 - Claude.ai의 window.storage와 같은 모양: get은 {value}를
// 돌려주고 키가 없으면 throw, set(key, value).
// contextBridge로 노출한 속성은 수정 불가(non-configurable)라서 이름을 window.storage로
// 하면 가계부의 최상위 `const storage` 선언이 SyntaxError로 통째로 실패한다. 그래서 다른
// 이름으로 노출하고, ledger.html 맨 앞의 짧은 스크립트가 window.storage로 연결한다.
contextBridge.exposeInMainWorld("__ledgerStorage", {
  get: async (key) => {
    const r = ipcRenderer.sendSync("ledger-get", key);
    if (!r.ok) throw new Error(r.error);
    return r.result;
  },
  set: async (key, value) => {
    ipcRenderer.sendSync("ledger-set", key, value);
  },
});

// 파일 관리(제품 사진·업로드). 메인 창의 상품 패널(iframe)과 일괄 작업 창이 같이 쓴다.
// 파인더에서 끌어온 파일의 실제 경로는 webUtils로 얻는다(Electron 32부터 File.path가 없어졌다).
contextBridge.exposeInMainWorld("files", {
  list: () => ipcRenderer.invoke("files-list"),
  thumb: (id, name, height) => ipcRenderer.invoke("files-thumb", id, name, height),
  setName: (id, name) => ipcRenderer.invoke("files-set-name", id, name),
  saveListing: (id, edits) => ipcRenderer.invoke("files-save-listing", id, edits),
  selfcheckStatus: () => ipcRenderer.invoke("files-selfcheck-status"),
  selfcheckRun: () => ipcRenderer.invoke("files-selfcheck-run"),
  saveSize: (id, form) => ipcRenderer.invoke("files-save-size", id, form),
  reorder: (id, names) => ipcRenderer.invoke("files-reorder", id, names),
  move: (fromId, name, toId) => ipcRenderer.invoke("files-move", fromId, name, toId),
  add: (id, paths) => ipcRenderer.invoke("files-add", id, paths),
  openPhoto: (id, name) => ipcRenderer.invoke("files-open-photo", id, name),
  deletePhoto: (id, name) => ipcRenderer.invoke("files-delete-photo", id, name),
  openFolder: (id) => ipcRenderer.invoke("files-open-folder", id),
  openTxt: (id) => ipcRenderer.invoke("files-open-txt", id),
  makeFruitsThumb: (id) => ipcRenderer.invoke("files-make-fruits-thumb", id),
  addTags: (paths) => ipcRenderer.invoke("files-add-tags", paths),
  readMaterials: (id) => ipcRenderer.invoke("files-read-materials", id),
  addWorn: (id, paths, replace) => ipcRenderer.invoke("files-add-worn", id, paths, replace),
  addMeasure: (id, paths) => ipcRenderer.invoke("files-add-measure", id, paths),
  finish: (id) => ipcRenderer.invoke("files-finish", id),
  addUnsorted: (paths) => ipcRenderer.invoke("files-add-unsorted", paths),
  sort: () => ipcRenderer.invoke("files-sort"),
  suggestNames: () => ipcRenderer.invoke("files-suggest-names"),
  psBackground: () => ipcRenderer.invoke("files-ps-background"),
  psFit: () => ipcRenderer.invoke("files-ps-fit"),
  psSaveAll: () => ipcRenderer.invoke("files-ps-saveall"),
  upload: (ids, platforms) => ipcRenderer.invoke("files-upload", ids, platforms),
  cancelUpload: () => ipcRenderer.invoke("files-cancel-upload"),
  fruitsTaxonomy: () => ipcRenderer.invoke("files-fruits-taxonomy"),
  saveFruits: (id, patch) => ipcRenderer.invoke("files-save-fruits", id, patch),
  fruitsLogin: () => ipcRenderer.invoke("files-fruits-login"),
  fruitsStatus: () => ipcRenderer.invoke("files-fruits-status"),
  instaStatus: () => ipcRenderer.invoke("files-insta-status"),
  instaLogin: () => ipcRenderer.invoke("files-insta-login"),
  instaPreview: (id) => ipcRenderer.invoke("files-insta-preview", id),
  fruitsPreview: (id) => ipcRenderer.invoke("files-fruits-preview", id),
  openShot: (p) => ipcRenderer.invoke("files-open-shot", p),
  clearTaskError: (id, kind) => ipcRenderer.invoke("files-clear-task-error", id, kind),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onChanged: (cb) => ipcRenderer.on("files-changed", () => cb()),
});
