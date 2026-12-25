import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync } from "node:fs";
import { ExpertCharacter } from "../src/client/components/ExpertCharacter";
for (const [avatar, color] of Object.entries({
  captain: "#377cd9",
  pixel: "#03a789",
  muse: "#ee8646",
  astro: "#656adf",
  sentinel: "#cf527c",
  scout: "#8854d8",
  vault: "#278db8",
  sprout: "#64a830",
  rocket: "#e45940",
})) {
  const svg = renderToStaticMarkup(
    <ExpertCharacter avatar={avatar} color={color} size={64} />,
  ).match(/<svg.*<\/svg>/s)![0];
  writeFileSync("website/site/assets/" + avatar + ".svg", svg);
}
