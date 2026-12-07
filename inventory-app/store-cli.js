// 재고를 앱 밖에서 고칠 때 쓰는 입구(Claude용). 앱과 똑같이 store.js로만 저장하므로
// 앱을 끄지 않아도 되고, 상태·가격을 바꾸면 이력도 똑같이 남는다.
//   node store-cli.js get <id>
//   node store-cli.js update <id> '<json patch>'
//   node store-cli.js delete <id>
//   node store-cli.js history [id]
const path = require("node:path");
const os = require("node:os");
const store = require("./store");

const DB_FILE = process.env.INVENTORY_DB || path.join(os.homedir(), "Library/Application Support/inventory-app/inventory.json");
const [cmd, id, json] = process.argv.slice(2);

if (cmd === "get") console.log(JSON.stringify(store.loadItems(DB_FILE).find((i) => i.id === id) || null, null, 2));
else if (cmd === "update") console.log(JSON.stringify(store.updateItem(DB_FILE, id, JSON.parse(json)), null, 2));
else if (cmd === "delete") console.log(store.deleteItem(DB_FILE, id));
else if (cmd === "history") {
  for (const h of store.loadHistory(DB_FILE)) if (!id || h.id === id) console.log(JSON.stringify(h));
} else {
  console.error("사용법: get <id> | update <id> '<json>' | delete <id> | history [id]");
  process.exit(1);
}
