"""Runtime guard for a ComfyUI core race in comfy/model_management.py (seen on 0.46 - 0.49).

The problem (open upstream: ComfyUI issue #14365, PRs #14409 and #17889):
  free_memory() collects list INDEXES of current_loaded_models, then unloads models one by one.
  Unloading can garbage-collect another model; its weakref finalizer runs cleanup_models(),
  which pops entries from current_loaded_models in the middle of the loop. The saved indexes
  then point at the wrong entries:
    - "IndexError: list index out of range" inside free_memory, or
    - an unloaded entry (real_model = None) stays in the list, and the next cleanup_models_gc()
      / is_dead() call raises "TypeError: 'NoneType' object is not callable". When that happens
      in execute_async the ComfyUI prompt worker thread dies: the next run never starts and
      cannot be cancelled until the server is restarted.

What this guard does (no core file is edited, ComfyUI stays stock):
  1. While free_memory() runs, cleanup_models() calls are DEFERRED, so the list does not change
     under its indexes; they run once free_memory() returns.
  2. cleanup_models() removes entries by identity and also drops entries whose model was
     already unloaded (real_model is None).
  3. LoadedModel.is_dead() tolerates real_model being None (same check as PR #14409).
Remove this file and its import in __init__.py once the upstream fix ships in a ComfyUI release.
"""
import logging

import comfy.model_management as mm

_TAG = "[llm-prompter-v2] memory guard"


def _install():
    if getattr(mm, "_artfat_memory_guard", False):
        return
    needed = ("free_memory", "cleanup_models", "LoadedModel", "current_loaded_models")
    if not all(hasattr(mm, n) for n in needed):
        logging.warning("%s: this ComfyUI has no %s, guard not applied", _TAG, needed)
        return

    state = {"depth": 0, "pending": False}
    orig_free_memory = mm.free_memory

    def _safe_cleanup_models(*args, **kwargs):
        if state["depth"] > 0:          # called from a finalizer while free_memory walks the list
            state["pending"] = True
            return
        lst = mm.current_loaded_models
        dead = []
        for lm in list(lst):
            rm = getattr(lm, "real_model", None)
            if rm is None or rm() is None:   # unloaded entry, or its model was garbage-collected
                dead.append(lm)
        for lm in dead:
            for i in range(len(lst) - 1, -1, -1):
                if lst[i] is lm:
                    del lst[i]
                    break

    def _guarded_free_memory(*args, **kwargs):
        state["depth"] += 1
        try:
            return orig_free_memory(*args, **kwargs)
        finally:
            state["depth"] -= 1
            if state["depth"] == 0 and state["pending"]:
                state["pending"] = False
                _safe_cleanup_models()

    def _safe_is_dead(self):
        rm = getattr(self, "real_model", None)
        return rm is not None and rm() is not None and self.model is None

    mm.cleanup_models = _safe_cleanup_models
    mm.free_memory = _guarded_free_memory
    mm.LoadedModel.is_dead = _safe_is_dead
    mm._artfat_memory_guard = True
    print(f"{_TAG} applied (free_memory / cleanup_models / is_dead).")


try:
    _install()
except Exception as e:  # never block ComfyUI start over this
    logging.warning("%s not applied: %s", _TAG, e)
