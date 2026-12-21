#!/usr/bin/env bash
# 職制ハブ マニュアルを組み立てて cpc に上げる。
# 使い方: bash manual/publish.sh   （リポジトリのルートで）
# 公開先: https://cpc.instyle.group/html/ig-shokusei-hub-manual/{leader,member,admin,onoff}.html
set -euo pipefail
cd "$(dirname "$0")"
DEST=/var/www/cpc/html/ig-shokusei-hub-manual
BASE=https://cpc.instyle.group/html/ig-shokusei-hub-manual

python3 _src/build.py
for f in leader.html member.html admin.html onoff.html; do bash ../../scripts/check-ogp.sh "$f"; done

ssh conoha-root "mkdir -p $DEST/img"
# 公開するのは 4 枚の HTML と img/*.png だけ（_src / _raw / このスクリプトは上げない）
rsync -a --delete --include='leader.html' --include='member.html' --include='admin.html' --include='onoff.html' --include='img/' --include='img/*.png' --exclude='*' ./ "conoha-root:$DEST/"
ssh conoha-root "cd $DEST && chown -R \$(stat -c %U ..):\$(stat -c %G ..) . && find . -type d -exec chmod 755 {} + && find . -type f -exec chmod 644 {} +"

fail=0
for u in leader.html member.html admin.html onoff.html; do
  code=$(curl -sSo /dev/null -w '%{http_code}' "$BASE/$u")
  echo "$code $BASE/$u"
  [ "$code" = 200 ] || fail=1
done
exit $fail
