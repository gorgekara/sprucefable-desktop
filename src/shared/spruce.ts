import type { StarterExpertTemplate } from "./types.js";
export type SpruceExpert = Pick<
  StarterExpertTemplate,
  "slug" | "name" | "field" | "avatar" | "color"
> & { visible: boolean };
export type Room = {
  id: string;
  name: string;
  members: string[];
  typing?: string;
};
export type Post = {
  publishedUrl?: string;
  reactions?: string[];
  files?: SpruceFile[];
  id: number;
  author: string | null;
  content: string;
  time: number;
  invite: string | null;
};
// Keys are expert slugs or "$default". Values are providerId/modelId.
export type SpruceModels = Record<string, string>;
export type Workspace = {
  xAccount?: import("./xSchedule.js").XAccount | null;
  models: SpruceModels;
  experts: SpruceExpert[];
  rooms: Room[];
  posts: Post[];
};

export const spruceFileLimit = 4;
export const spruceFileBytes = 8 * 1024 * 1024;
export const spruceExtensions =
  "png jpg jpeg webp gif pdf txt md csv tsv json yaml yml log js jsx ts tsx css html xml sql py rs go java swift sh toml".split(
    " ",
  );
export type SpruceFile = {
  id: string;
  name: string;
  size: number;
  mime: string;
  note: string;
};
