"""Artfat Refs Splitter: a numbered pass-through for the prompter's `refs` wires.

Wire N out of the prompter's `refs` socket carries reference N (<Image N>). This node takes those
wires on ref_1, ref_2 ... and hands each one out again on the output with the SAME number, so one
reference can go to several conditioning nodes (for example P-H3 and the standard H3-Image) with
its number kept and painted on every outgoing wire. Nothing is changed: input N is output N.

The canvas side (web/refs_splitter.js) shows only the connected inputs plus one free input, the
same number of outputs, and paints the reference number on every wire leaving an output.
"""
from .helpers import any_type

MAX_REFS = 10


class ArtfatRefsSplitter:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {},
            "optional": {
                f"ref_{i}": (any_type, {"tooltip": f"Reference {i} from the prompter's refs output."})
                for i in range(1, MAX_REFS + 1)
            },
        }

    RETURN_TYPES = (any_type,) * MAX_REFS
    RETURN_NAMES = tuple(f"ref_{i}" for i in range(1, MAX_REFS + 1))
    FUNCTION = "run"
    CATEGORY = "Artfat/LLM"
    DESCRIPTION = ("Numbered pass-through for the prompter's refs: input N comes out on output N, "
                   "and an output can feed any number of nodes.")

    def run(self, **kw):
        return tuple(kw.get(f"ref_{i}") for i in range(1, MAX_REFS + 1))


NODE_CLASS_MAPPINGS = {"ArtfatRefsSplitter": ArtfatRefsSplitter}
NODE_DISPLAY_NAME_MAPPINGS = {"ArtfatRefsSplitter": "Artfat Refs Splitter (розгалужувач рефів)"}
