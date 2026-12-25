set -eu
cd "$(dirname "$0")"
base=../../macos/render_icon.swift
tmp=$(mktemp -d)
{
  sed '/^let markLayer =/,$d;s/^let markPath =/var markPath =/' "$base"
  echo 'if CommandLine.arguments[2] != "Mirror" { markPath = CGMutablePath() }'
  cat studies.swift
  sed -n '/^let markLayer =/,$p' "$base" | sed '/^surfaceLayer.addSublayer(markLayer)/i\
if design == "Woodcut" { markLayer.fillColor = markLayer.strokeColor }
'
} > "$tmp/main.swift"
sed -i "" "/^surfaceLayer.addSublayer(markLayer)/r cut.swift" "$tmp/main.swift"
swiftc "$tmp/main.swift" -o "$tmp/icon"
i=0
for design in Mirror Switchback Canopy Storybook Woodcut; do
  i=$((i+1))
  "$tmp/icon" "$i-$design.png" "$design"
done
