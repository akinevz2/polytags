// src/commands/menu.ts — the TAG MENU: the right-click surface on the
// polybar tagspace labels (the A3 binding in render.ts). A themed rofi
// list over the clicked tagspace:
//
//   polytags menu <tag>
//
//   focus this tagspace      herbstclient use <tag>
//   add tagspace             the smallest free numeric, then enter it
//   close this tagspace      the clients move to the first occupied one
//                            (the last tagspace never dies; hlwm moves
//                            the view itself when the focused one goes)
//   app launcher             polyframes launch (the rofi drun/run)
//
// The entries are ACTIONS, not arguments — each one executes and the
// menu closes. Escape cancels (nothing runs).
import { defineCommand } from "@bunli/core";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

interface MenuResult {
    rc: number;
    selection: string;
}

function spawnEnv(): Record<string, string> {
    const { WAYLAND_DISPLAY: _strip, ...rest } = process.env;
    return { ...rest, DISPLAY: process.env.DISPLAY || "localhost:0.0" };
}

function themePath(): string | null {
    const input = `${process.env.HOME}/.config/rofi/input.rasi`;
    if (existsSync(input)) return input;
    const palette = `${process.env.HOME}/.config/rofi/command.rasi`;
    return existsSync(palette) ? palette : null;
}

/** the A3 menu opens from a RIGHT CLICK on the tagspace label: attach
 *  it to the interaction point — the pointer (xdotool, fail-soft) —
 *  bottom-anchored just above the polybar; no -theme-str when the
 *  pointer/geometry reads fail (rofi centers). */
function positionArgs(): string[] {
    const { execFileSync } = require("node:child_process");
    let px: number | null = null;
    try {
        const out = execFileSync("xdotool", ["getmouselocation"]).toString();
        px = Number(/^x:(\d+)/.exec(out)?.[1]);
    } catch {
        return [];
    }
    if (!Number.isFinite(px)) return [];
    const mon = execFileSync("herbstclient", ["attr", "monitors.focus.geometry"], { env: spawnEnv() })
        .toString().trim();
    const m = mon.match(/^(\d+)x(\d+)([+-]\d+)([+-]\d+)$/);
    if (!m) return [];
    const monW = Number(m[1]);
    const monY = Number(m[3]);
    const monH = Number(m[4]);
    const work = execFileSync("herbstclient", ["attr", "tags.focus.tiling.root.content_geometry"], { env: spawnEnv() })
        .toString().trim();
    const w = work.match(/^(\d+)x(\d+)([+-]\d+)([+-]\d+)$/);
    const padBottom = w ? (monY + monH) - (Number(w[4]) + Number(w[2])) : 0;
    if (padBottom <= 0) return [];
    const gap = 4;
    return ["-theme-str", `window { anchor: south; x-offset: ${Math.round(px - monW / 2)}px; y-offset: -${padBottom + gap}px; }`];
}

function menu(prompt: string, entries: readonly string[]): MenuResult {
    const theme = themePath();
    const argv = [
        "rofi", "-dmenu", "-i", "-p", prompt,
        ...(theme ? ["-theme", theme] : []),
        ...positionArgs(),
        "-no-auto-select",
    ];
    try {
        const res = Bun.spawnSync(argv, {
            input: `${entries.join("\n")}\n`,
            env: spawnEnv(),
        });
        return {
            rc: res.status ?? 1,
            selection: res.stdout.toString().trim(),
        };
    } catch {
        return { rc: 1, selection: "" };
    }
}

/** the smallest free numeric tagspace name (the tags from tag_status). */
function freeNumeric(tags: readonly string[]): string {
    const taken = new Set(tags);
    for (let i = 1; ; i += 1) {
        if (!taken.has(String(i))) return String(i);
    }
}

function tagStatusTags(): string[] {
    const r = Bun.spawnSync(["herbstclient", "tag_status"], { env: spawnEnv() });
    return r.stdout.toString()
        .split("\t")
        .map((s) => s.trim())
        .filter((s) => s.length > 1)
        .map((s) => s.slice(1));
}

function shq(s: string): string {
    return `'${s.replaceAll("'", `'\\''`)}'`;
}

export default defineCommand({
    name: "menu" as never,
    description: "the tag menu: focus / add / close / the app launcher",
    handler: async ({ positional }) => {
        const tag = positional[0] ?? "";
        if (tag === "") {
            process.stderr.write("polytags menu: a tag name is required\n");
            process.exit(2);
        }
        const tags = tagStatusTags();
        const numeric = freeNumeric(tags);
        const entries = [
            `focus ${tag}`,
            `add tagspace (${numeric})`,
            `close this tagspace (${tag})`,
            "app launcher",
        ];
        const { rc, selection } = menu(`tagspace: ${tag}`, entries);
        if (rc !== 0 || selection === "") process.exit(0); // Escape: nothing runs
        if (selection.startsWith("focus ")) {
            Bun.spawnSync(["herbstclient", "use", tag], { env: spawnEnv() });
        } else if (selection.startsWith("add ")) {
            Bun.spawnSync(["herbstclient", "add", numeric], { env: spawnEnv() });
            Bun.spawnSync(["herbstclient", "use", numeric], { env: spawnEnv() });
        } else if (selection.startsWith("close this")) {
            // the clients move to the first other tagspace; the last
            // tagspace never dies
            const others = tags.filter((t) => t !== tag);
            if (others.length === 0) {
                Bun.spawnSync(["dunstify", "polytags", `the last tagspace (${tag}) never dies`], {
                    env: spawnEnv(),
                });
                process.exit(0);
            }
            Bun.spawnSync(["herbstclient", "merge_tag", tag, others[0]], { env: spawnEnv() });
        } else if (selection === "app launcher") {
            Bun.spawnSync(["herbctl", "launch"], { env: spawnEnv(), stdio: "ignore" });
        }
        process.exit(0);
    },
});
