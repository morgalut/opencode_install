"""Tk-free tests for the pure helpers in code_review.py (patch parsing, layouts, insights).
Usage: python3 -I code_review_helpers.py /path/to/extracted/code_review.py"""
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("code_review", sys.argv.pop(1))
cr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cr)  # imports tkinter but never creates a window

TWO_FILES = """diff --git a/a.py b/a.py
--- a/a.py
+++ b/a.py
@@ -1,4 +1,4 @@
 import os
-x = 1
-y = 2
+x = 10
 z = 3
@@ -20,2 +20,3 @@ def f():
 keep
+added
 end
diff --git a/b.js b/b.js
new file mode 100644
--- /dev/null
+++ b/b.js
@@ -0,0 +1,2 @@
+const a = 1
+// c
""".splitlines()


def kinds(entries):
    return [e["kind"] for e in entries]


class Parse(unittest.TestCase):
    def test_kinds_numbers_and_filenames(self):
        e = cr.parse_patch(TWO_FILES)
        self.assertEqual(len(e), len(TWO_FILES))
        self.assertEqual(kinds(e)[:12], ["meta", "file", "file", "hunk", "ctx", "del", "del", "add", "ctx", "hunk", "ctx", "add"])
        self.assertEqual((e[5]["old"], e[5]["new"]), (2, None))
        self.assertEqual((e[7]["old"], e[7]["new"]), (None, 2))
        self.assertEqual((e[8]["old"], e[8]["new"]), (4, 3))
        self.assertEqual((e[11]["new"]), 21)
        self.assertEqual([x["row"] for x in e], list(range(1, len(e) + 1)))
        self.assertEqual(e[5]["filename"], "b/a.py")
        self.assertEqual(e[-1]["filename"], "b/b.js")
        self.assertEqual(e[-1]["kind"], "add")
        self.assertEqual(e[5]["code"], "x = 1")

    def test_removed_line_that_looks_like_a_header_is_content(self):
        lines = ["--- a/f.txt", "+++ b/f.txt", "@@ -1,2 +1,1 @@", "--- not a header", " keep"]
        e = cr.parse_patch(lines)
        self.assertEqual(kinds(e), ["file", "file", "hunk", "del", "ctx"])
        self.assertEqual(e[3]["code"], "-- not a header")

    def test_no_newline_marker_and_blank_context(self):
        lines = ["--- a/f", "+++ b/f", "@@ -1,2 +1,2 @@", "-a", "\\ No newline at end of file", "+b", "", ]
        e = cr.parse_patch(lines)
        self.assertEqual(kinds(e), ["file", "file", "hunk", "del", "meta", "add", "ctx"])

    def test_garbage_and_empty_do_not_crash(self):
        self.assertEqual(cr.parse_patch([]), [])
        e = cr.parse_patch(["hello", "+stray", "-gone", " ctx", "@@ nonsense"])
        self.assertEqual(kinds(e), ["meta", "add", "del", "ctx", "meta"])

    def test_browse_entries(self):
        e = cr.browse_entries("x.py", ["a", "b"])
        self.assertEqual([(x["row"], x["code"], x["filename"]) for x in e], [(1, "a", "x.py"), (2, "b", "x.py")])


class Layout(unittest.TestCase):
    def setUp(self):
        self.entries = cr.parse_patch(TWO_FILES)
        self.layout = cr.build_side_by_side(self.entries)

    def test_every_row_has_exactly_one_annotation_slot(self):
        slots = cr.annotation_slots(self.layout)
        self.assertEqual(sorted(slots), list(range(1, len(TWO_FILES) + 1)))
        for row, (index, side) in slots.items():
            cell = self.layout[index]["right" if side else "left"]
            self.assertEqual(cell["row"], row)

    def test_changes_are_paired_and_padded(self):
        # rows 6,7 are '-' and row 8 is '+': one pair, then a pad on the right
        pairs = [(i["left"] and i["left"]["row"], i["right"] and i["right"]["row"]) for i in self.layout if not i["span"]]
        self.assertIn((6, 8), pairs)
        self.assertIn((7, None), pairs)
        self.assertIn((None, 12), pairs)  # pure addition: left is padding

    def test_context_on_both_sides_and_spans(self):
        ctx = [i for i in self.layout if not i["span"] and i["left"] and i["right"] and i["left"]["kind"] == "ctx"]
        self.assertTrue(ctx)
        for item in ctx:
            self.assertEqual(item["left"]["row"], item["right"]["row"])
        spans = [i for i in self.layout if i["span"]]
        self.assertEqual([s["left"]["kind"] for s in spans].count("hunk"), 3)
        self.assertTrue(all(s["left"] is s["right"] for s in spans))

    def test_row_at_falls_back_across_padding_and_clamps(self):
        index = next(i for i, item in enumerate(self.layout) if item["left"] is None and not item["span"])
        self.assertEqual(cr.row_at(self.layout, index, 0), self.layout[index]["right"]["row"])
        self.assertEqual(cr.row_at(self.layout, -5, 0), self.layout[0]["left"]["row"])
        self.assertEqual(cr.row_at(self.layout, 10_000, 1), self.layout[-1]["right"]["row"])

    def test_panes_stay_aligned_and_carry_syntax(self):
        left, right = cr.side_lines(self.layout, 0), cr.side_lines(self.layout, 1)
        self.assertEqual(len(left), len(right))
        self.assertEqual(len(left), len(self.layout))
        self.assertTrue(all("\n" not in x["text"] for x in left + right))
        bgs = {x["bg"] for x in left}
        self.assertIn("-", bgs)
        self.assertIn("pad", {x["bg"] for x in left + right})
        self.assertNotIn("-", {x["bg"] for x in right})
        self.assertIn("+", {x["bg"] for x in right})
        js = next(x for x in right if x["text"].endswith("const a = 1"))
        self.assertIn("keyword", [t for _, _, t in js["spans"]])  # JavaScript lexer chosen from b/b.js
        py = next(x for x in left if x["text"].endswith("import os"))
        self.assertIn("keyword", [t for _, _, t in py["spans"]])
        for line in left + right:
            for start, end, _ in line["spans"]:
                self.assertTrue(0 <= start < end <= len(line["text"]), line)

    def test_empty_and_only_additions(self):
        self.assertEqual(cr.build_side_by_side([]), [])
        only = cr.build_side_by_side(cr.parse_patch(["--- /dev/null", "+++ b/n.txt", "@@ -0,0 +1,1 @@", "+hi"]))
        self.assertEqual([i["span"] for i in only], [True, True, True, False])
        self.assertIsNone(only[-1]["left"])
        self.assertEqual(cr.annotation_slots(only)[4], (3, 1))


class Inline(unittest.TestCase):
    def test_one_line_per_patch_line_and_default_tags(self):
        e = cr.parse_patch(TWO_FILES)
        shown = cr.inline_lines(e)
        self.assertEqual([x["row"] for x in shown], list(range(1, len(TWO_FILES) + 1)))
        self.assertEqual([x["text"] for x in shown], TWO_FILES)
        self.assertEqual(shown[5]["bg"], "-")
        self.assertEqual(shown[7]["bg"], "+")
        self.assertEqual(shown[3]["bg"], "@")
        self.assertEqual(shown[1]["spans"], [(0, len(TWO_FILES[1]), "header")])
        self.assertTrue(all(0 <= s < t <= len(x["text"]) for x in shown for s, t, _ in x["spans"]))

    def test_browse_has_no_markers_or_backgrounds(self):
        shown = cr.inline_lines(cr.browse_entries("x.py", ["import os", "-minus"]), browse=True)
        self.assertEqual([x["bg"] for x in shown], ["", ""])
        self.assertEqual(shown[0]["spans"][0][:2], (0, 6))

    def test_layout_constants_and_cli(self):
        self.assertEqual(cr.LAYOUTS, ("inline", "side-by-side"))
        self.assertEqual(cr.parse_args(["p.diff"]).layout, "inline")
        args = cr.parse_args(["--layout", "side-by-side", "--insights", "i.json", "p.diff"])
        self.assertEqual((args.layout, str(args.insights), str(args.file), args.view), ("side-by-side", "i.json", "p.diff", False))
        with self.assertRaises(SystemExit):
            cr.parse_args(["--layout", "overlay", "p.diff"])
        self.assertTrue(cr.parse_args(["--view", "f.py"]).view)


DIGEST = "ab" * 32


def write(doc, raw=None):
    handle = tempfile.NamedTemporaryFile("wb", suffix=".json", delete=False)
    handle.write(raw if raw is not None else json.dumps(doc).encode())
    handle.close()
    return handle.name


def good(**extra):
    doc = {"version": 1, "patchSha256": DIGEST, "agent": "reviewer", "model": {"providerID": "openai", "id": "o3"}, "summary": "Sum",
           "files": [{"path": "a.py", "insights": [{"severity": "risk", "text": "Bad"}]}, {"path": "b.js", "insights": []}], "general": []}
    doc.update(extra)
    return doc


class Insights(unittest.TestCase):
    def test_ok_requires_matching_digest(self):
        ok = cr.load_insights(write(good()), DIGEST)
        self.assertEqual((ok["state"], ok["model"], ok["agent"]), ("ok", "openai/o3", "reviewer"))
        other = cr.load_insights(write(good()), "cd" * 32)
        self.assertEqual(other["state"], "mismatch")
        self.assertNotIn("files", other)  # content of another patch is never shown

    def test_invalid_inputs_never_raise(self):
        self.assertEqual(cr.load_insights("/nonexistent/x.json", DIGEST)["state"], "invalid")
        self.assertEqual(cr.load_insights(write(None, b"not json"), DIGEST)["state"], "invalid")
        self.assertEqual(cr.load_insights(write(None, b"\xff\xfe"), DIGEST)["state"], "invalid")
        self.assertEqual(cr.load_insights(write({"version": 2, "files": []}), DIGEST)["state"], "invalid")
        self.assertEqual(cr.load_insights(write([1]), DIGEST)["state"], "invalid")
        self.assertEqual(cr.load_insights(write(None, b" " * (cr.MAX_INSIGHTS_BYTES + 1)), DIGEST)["state"], "invalid")

    def test_content_is_bounded_and_sanitized(self):
        doc = good(summary="s" * 5000, files=[{"path": "p" * 900, "insights": [{"severity": "evil", "text": "x\x07y" + "z" * 900}] * 30}, "junk", {"path": ""}, {"path": 1}])
        ok = cr.load_insights(write(doc), DIGEST)
        self.assertEqual(len(ok["summary"]), 800)
        self.assertEqual(len(ok["files"]), 1)
        self.assertEqual(len(ok["files"][0]["path"]), 500)
        items = ok["files"][0]["insights"]
        self.assertEqual((len(items), items[0]["severity"], len(items[0]["text"])), (12, "info", 600))
        self.assertNotIn("\x07", items[0]["text"])

    def test_file_rows_and_grouped_display(self):
        entries = cr.parse_patch(TWO_FILES)
        rows = cr.file_rows(entries)
        self.assertEqual(rows, {"a.py": 2, "b.js": 17})
        ok = cr.load_insights(write(good(general=[{"severity": "info", "text": "G"}])), DIGEST)
        shown = cr.insight_lines(ok, rows, DIGEST)
        texts = [x["text"] for x in shown]
        self.assertTrue(texts[0].startswith("Advisory only"))
        self.assertIn(DIGEST[:16], texts[0])
        self.assertLess(texts.index("▸ a.py  (1)"), texts.index("▸ b.js  (0)"))
        self.assertEqual([x["jump"] for x in shown if x["tag"] == "fileh"], [2, 17, None])
        self.assertIn("    [risk] Bad", texts)
        self.assertIn("    no concerns reported", texts)
        self.assertEqual(shown[-1]["text"], "    [info] G")

    def test_unusable_insights_say_approve_is_disabled(self):
        for state in ("invalid", "mismatch"):
            shown = cr.insight_lines({"state": state, "reason": "why"}, {}, DIGEST)
            self.assertTrue(any("Approve is disabled" in x["text"] for x in shown))


class FakeVar:
    def __init__(self, value=""):
        self.value, self.traces = value, []

    def get(self):
        return self.value

    def set(self, value):
        self.value = value
        for callback in list(self.traces):
            callback()

    def trace_add(self, _mode, callback):
        self.traces.append(callback)


class GuiSmoke(unittest.TestCase):
    """Runs review() against stand-ins for Tk/ttk: no window is created. Catches wiring errors and checks
    which rows get notes in each layout."""

    def run_review(self, text, scenario, **kwargs):
        from unittest import mock
        tk_mock, ttk_mock = mock.MagicMock(), mock.MagicMock()
        tk_mock.Tk.return_value.winfo_screenwidth.return_value = 1920
        tk_mock.Tk.return_value.winfo_screenheight.return_value = 1080
        tk_mock.StringVar, tk_mock.BooleanVar = FakeVar, FakeVar
        texts, buttons, radios, objects = [], {}, [], {}
        self.objects = objects
        packs, frames, checks = [], [], []
        self.packs, self.frames, self.checks = packs, frames, checks

        def make_frame(*a, **k):
            widget = mock.MagicMock()
            widget.pack.side_effect = lambda *x, **y: packs.append((widget, y))
            frames.append((widget, a[0] if a else None))
            return widget
        ttk_mock.Frame.side_effect = make_frame
        ttk_mock.Checkbutton.side_effect = lambda *a, **k: (checks.append(k) or mock.MagicMock())

        def make_text(*a, **k):
            widget = mock.MagicMock()
            widget.index.side_effect = lambda spec: widget.click_index
            widget.click_index = "1.0"
            texts.append(widget)
            return widget
        tk_mock.Text.side_effect = make_text
        def make_button(*a, **k):
            widget = mock.MagicMock()
            buttons[k.get("text")], objects[k.get("text")] = k["command"], widget
            return widget
        ttk_mock.Button.side_effect = make_button
        ttk_mock.Radiobutton.side_effect = lambda *a, **k: (radios.append(k) or mock.MagicMock())
        entry_var = {}
        ttk_mock.Entry.side_effect = lambda *a, **k: (entry_var.update(var=k["textvariable"], parent=a[0]) or mock.MagicMock())
        out = []
        tk_mock.Tk.return_value.mainloop.side_effect = lambda: scenario(texts, buttons, radios, entry_var)
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / kwargs.pop("name", "p.diff")
            target.write_text(text)
            insights = kwargs.pop("insights", None)
            if insights is not None:
                digest = hashlib.sha256(text.encode()).hexdigest()
                kwargs["insights_path"] = write(insights(digest))
            with mock.patch.object(cr, "tk", tk_mock), mock.patch.object(cr, "ttk", ttk_mock), \
                    mock.patch("builtins.print", side_effect=lambda value: out.append(value)):
                cr.review(target, **kwargs)
        return json.loads(out[-1]) if out else None

    def click(self, widget, line):
        widget.click_index = f"{line}.4"
        handler = [c.args[1] for c in widget.bind.call_args_list if c.args[0] == "<ButtonRelease-1>"][-1]
        handler(type("E", (), {"widget": widget, "x": 1, "y": 1})())

    def test_inline_notes_use_patch_rows(self):
        def scenario(texts, buttons, radios, entry):
            self.assertEqual(len(texts), 1)
            self.click(texts[0], 6)
            entry["var"].set("explain")
            buttons["Request changes"]()
        result = self.run_review("\n".join(TWO_FILES), scenario)
        self.assertEqual(result["decision"], "changes_requested")
        self.assertEqual(result["comments"], [{"line": 6, "text": "explain"}])

    def test_side_by_side_clicks_map_to_patch_rows_and_survive_switching(self):
        state = {}

        def scenario(texts, buttons, radios, entry):
            self.assertEqual(len(texts), 1)
            self.click(texts[0], 8)
            entry["var"].set("inline note on +")
            side = next(r for r in radios if r["value"] == "side-by-side")
            side["variable"].set("side-by-side")
            side["command"]()
            self.assertEqual(len(texts), 3, "two new panes were built")
            left, right = texts[1], texts[2]
            layout = cr.build_side_by_side(cr.parse_patch(TWO_FILES))
            index = next(i for i, item in enumerate(layout) if item["left"] and item["left"]["row"] == 7) + 1
            self.click(left, index)  # the removed 'y = 2' on the left
            entry["var"].set("left note")
            inserted = [c.args[1] for w in (left, right) for c in w.insert.call_args_list if len(c.args) > 1 and "◆" in str(c.args[1])]
            self.assertIn("    ◆ inline note on +", inserted, "existing notes are re-applied after switching")
            self.assertIn("    ◆ left note", inserted)
            buttons["Request changes"]()
        result = self.run_review("\n".join(TWO_FILES), scenario, layout="inline")
        self.assertEqual(sorted((c["line"], c["text"]) for c in result["comments"]), [(7, "left note"), (8, "inline note on +")])

    def test_side_by_side_start_and_browse_ignores_layout(self):
        def scenario(texts, buttons, radios, entry):
            self.assertEqual(len(texts), 2)
            buttons["Decline"]()
        self.assertEqual(self.run_review("\n".join(TWO_FILES), scenario, layout="side-by-side")["decision"], "declined")

        def browse(texts, buttons, radios, entry):
            self.assertEqual((len(texts), len(radios)), (1, 0))
            self.click(texts[0], 1)
            entry["var"].set("n")
            buttons["Close"]()
        self.assertEqual(self.run_review("a = 1\nb = 2\n", browse, browse=True, layout="side-by-side", name="x.py")["decision"], "declined")

    def test_insights_panel_and_fail_closed_approve(self):
        patch = "\n".join(TWO_FILES)

        def approve_state(doc):
            seen = {}

            def scenario(texts, buttons, radios, entry):
                seen["texts"] = len(texts)
                seen["last"] = self.objects["Approve exact patch"].state.call_args_list[-1].args[0]
                shown = "".join(c.args[1] for c in texts[0].insert.call_args_list if len(c.args) > 1)
                seen["shown"] = shown
                buttons["Decline"]()
            self.run_review(patch, scenario, insights=doc)
            return seen
        ok = approve_state(lambda digest: good(patchSha256=digest))
        self.assertEqual(ok["last"], ["!disabled"], "advisory insights never block or force approval")
        self.assertEqual(ok["texts"], 2)  # the insights panel, then the inline diff view
        self.assertIn("▸ a.py  (1)", ok["shown"])
        self.assertIn("[risk] Bad", ok["shown"])
        for doc in (lambda digest: good(patchSha256="00" * 32), lambda digest: {"version": 9}):
            blocked = approve_state(doc)
            self.assertEqual(blocked["last"], ["disabled"], "consultation requested but unusable: approve disabled")
            self.assertIn("Approve is disabled", blocked["shown"])

    def test_controls_are_bottom_anchored_and_insights_start_collapsed(self):
        patch = "\n".join(TWO_FILES)
        seen = {}

        def scenario(texts, buttons, radios, entry):
            footer = entry["parent"]
            order = [widget for widget, _ in self.packs]
            kwargs = dict((id(w), k) for w, k in self.packs)
            self.assertEqual(kwargs[id(footer)].get("side"), "bottom", "note box and buttons live in a bottom-anchored footer")
            parent = next(p for w, p in self.frames if w is footer)
            siblings = [w for w, p in self.frames if p is parent]
            expanding = [i for i, (w, k) in enumerate(self.packs) if k.get("expand") and w in siblings]
            footer_at = order.index(footer)
            self.assertTrue(expanding and all(footer_at < i for i in expanding),
                            "the footer is packed before every expanding widget, so it keeps its space")
            # Decline / Request changes / Approve sit in a frame packed inside that footer.
            actions = [w for w, parent in self.frames if parent is footer]
            self.assertTrue(actions)
            seen["collapsed"] = self.checks[0]["variable"].get()
            buttons["Decline"]()
        self.run_review(patch, scenario, insights=lambda digest: good(patchSha256=digest))
        self.assertFalse(seen["collapsed"], "insights panel is collapsed by default")

        def blocked_scenario(texts, buttons, radios, entry):
            seen["blocked_open"] = self.checks[0]["variable"].get()
            buttons["Decline"]()
        self.run_review(patch, blocked_scenario, insights=lambda digest: good(patchSha256="00" * 32))
        self.assertTrue(seen["blocked_open"], "unusable insights are shown so the user sees why Approve is disabled")

    def test_empty_patch_does_not_crash(self):
        def scenario(texts, buttons, radios, entry):
            buttons["Decline"]()
        for layout in ("inline", "side-by-side"):
            self.run_review("", scenario, layout=layout)


if __name__ == "__main__":
    unittest.main(argv=["x"], verbosity=1)
