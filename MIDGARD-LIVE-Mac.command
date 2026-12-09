#!/bin/zsh
# Bu dosyayi proje klasorunde tutun; Finder'dan cift tiklayarak baslatin.
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
midgard_project="${0:A:h}"
cd -- "$midgard_project"

function finish() {
  local result=$?
  if (( result != 0 )); then
    print ""
    print "MIDGARD LIVE başlatılamadı. Yukarıdaki hata iletisini paylaşabilirsiniz."
    read -r "?Pencereyi kapatmak için Enter tuşuna basın..."
  fi
  return $result
}
trap finish EXIT

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  print "Node.js 24 veya üstü ve npm gerekiyor."
  exit 1
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error("Node.js 24 veya üstü gerekiyor."); process.exit(1); }'
node -e 'if (require("./package.json").name !== "midgard-replay") { console.error("MIDGARD REPLAY proje klasörü bulunamadı."); process.exit(1); }'

# Yarım kalan kurulumlarda da kilit dosyasındaki bağımlılıkları yeniden kur.
if ! node -e 'const fs = require("node:fs"); const p = require("./package.json"); for (const name of Object.keys({...p.dependencies, ...p.devDependencies})) if (!fs.existsSync(`node_modules/${name}/package.json`)) process.exit(1); if (!fs.existsSync(require("electron"))) process.exit(1);' >/dev/null 2>&1; then
  print "Mac bağımlılıkları kuruluyor. İlk kurulum için internet bağlantısı gerekir."
  npm ci --no-audit --no-fund
fi

print "MIDGARD LIVE derleniyor..."
npm run build
print "MIDGARD LIVE açılıyor. Uygulama açıkken bu Terminal penceresini açık bırakın."
unset ELECTRON_RUN_AS_NODE MIDGARD_DEV_URL
npm start
