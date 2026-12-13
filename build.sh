#!/usr/bin/env bash
# 悟空 App 构建脚本（无需 Gradle / Android Studio）
# 依赖：JDK 17、Android SDK build-tools 34 + platforms/android-34
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/app/src/main"
OUT="$ROOT/build"
SDK="${ANDROID_SDK_ROOT:?请先设置 ANDROID_SDK_ROOT}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
JAVA="${JAVA_HOME:?请先设置 JAVA_HOME 到 JDK 17}/bin"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex" "$OUT/res"

echo "==> 1/6 编译资源"
"$BT/aapt2" compile --dir "$APP/res" -o "$OUT/res/resources.zip"

echo "==> 2/6 链接资源与清单"
"$BT/aapt2" link \
  -o "$OUT/unsigned.apk" \
  -I "$PLATFORM" \
  --manifest "$APP/AndroidManifest.xml" \
  -A "$APP/assets" \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name "1.0.0" \
  "$OUT/res/resources.zip"

echo "==> 3/6 编译 Java"
"$JAVA/javac" -source 8 -target 8 -encoding UTF-8 -nowarn -Xlint:-options \
  -bootclasspath "$PLATFORM" -classpath "$PLATFORM" \
  -d "$OUT/classes" \
  $(find "$APP/java" -name '*.java')

echo "==> 4/6 dex"
"$BT/d8" --release --min-api 21 --lib "$PLATFORM" \
  --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

echo "==> 5/6 打包"
cd "$OUT"
cp unsigned.apk packaged.apk
(cd "$OUT/dex" && zip -q -X "$OUT/packaged.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/packaged.apk" "$OUT/aligned.apk"

echo "==> 6/6 签名"
KS="$ROOT/keystore/wukong.jks"
if [ ! -f "$KS" ]; then
  mkdir -p "$ROOT/keystore"
  "$JAVA/keytool" -genkeypair -v -keystore "$KS" -alias wukong \
    -keyalg RSA -keysize 2048 -validity 10950 \
    -storepass wukong2026 -keypass wukong2026 \
    -dname "CN=Wukong AI, OU=Mobile, O=Wukong Studio, L=Zhengzhou, ST=Henan, C=CN" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-key-alias wukong \
  --ks-pass pass:wukong2026 --key-pass pass:wukong2026 \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out "$OUT/wukong-signed.apk" "$OUT/aligned.apk"

"$BT/apksigner" verify --print-certs "$OUT/wukong-signed.apk" | head -5
echo "==> 完成: $OUT/wukong-signed.apk"
