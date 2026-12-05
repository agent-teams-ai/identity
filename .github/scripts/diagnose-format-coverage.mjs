import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { runCommand } from "stack-toolchain";
import { parse } from "yaml";

const profile = parse(
  await readFile("architecture/foundation/quality-format-coverage.yaml", "utf8"),
);
const paths = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .toSorted();
const routes = profile.routes;
const formatFiles = paths.filter((path) => {
  if (!profile.maintainedRoots.some((root) => path === root || path.startsWith(root + "/"))) {
    return false;
  }
  return !routes.some(
    (route) =>
      route.files.includes(path) ||
      route.trees.some(
        (tree) =>
          path.startsWith(tree.path + "/") && tree.suffixes.some((suffix) => path.endsWith(suffix)),
      ),
  );
});
const report = await runCommand({
  command: "format:check",
  cwd: process.cwd(),
  signal: new AbortController().signal,
  budgetMs: 120_000,
  formatFiles,
});
process.stdout.write(
  JSON.stringify(
    {
      formatFilesCount: formatFiles.length,
      status: report.status,
      exitCode: report.exitCode,
      details: report.details,
    },
    null,
    2,
  ) + "\n",
);
