// the package's default entry is a UMD build whose internal requires esbuild can't follow,
// so a trigger.dev bundle fails with "Cannot find module './impl/format'". the ESM build bundles fine
import { findNodeAtLocation, parseTree, printParseErrorCode, type Node, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { sameLogin } from "./config";

// the policy file is HuJSON, with comments and trailing commas, so JSON.parse can't read it
function read(text: string): Node {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true });
  const first = errors[0];
  if (!root || first) {
    throw new Error(`the policy file doesn't parse${first ? `: ${printParseErrorCode(first.error)} at offset ${first.offset}` : ""}`);
  }
  return root;
}

const isLogin = (node: Node, login: string) => typeof node.value === "string" && sameLogin(node.value, login);

export function groupsContaining(text: string, login: string): string[] {
  const groups = findNodeAtLocation(read(text), ["groups"]);
  if (groups?.type !== "object") return [];
  return (groups.children ?? []).flatMap((property) => {
    const [name, members] = property.children ?? [];
    return name && members?.children?.some((member) => isLogin(member, login)) ? [String(name.value)] : [];
  });
}

// cuts the login out of the text itself, so every comment and line around it stays as it was.
// jsonc-parser's own modify() leaves a stray quote behind when it removes the last item of a
// one-line array, so the range is worked out here
export function removeFromGroups(text: string, login: string): { text: string; groups: string[] } {
  const groups = groupsContaining(text, login);
  for (const group of groups) {
    for (;;) {
      const list = findNodeAtLocation(read(text), ["groups", group]);
      const members = list?.children ?? [];
      const i = members.findIndex((member) => isLogin(member, login));
      if (!list || i === -1) break;

      const node = members[i]!;
      const next = members[i + 1];
      const previous = members[i - 1];
      const [start, end] =
        members.length === 1
          ? [list.offset + 1, list.offset + list.length - 1] // everything between the brackets
          : next
            ? [node.offset, next.offset] // the item, its comma and the space before the next one
            : [previous!.offset + previous!.length, node.offset + node.length]; // the comma before it and the item
      text = text.slice(0, start) + text.slice(end);
    }
  }
  return { text, groups };
}

// numbered lines let the model say exactly where it found each reference
export const numberLines = (text: string) =>
  text
    .split("\n")
    .map((line, i) => `${String(i + 1).padStart(3)}  ${line}`)
    .join("\n");
