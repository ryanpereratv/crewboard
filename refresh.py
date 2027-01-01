"""Nightly entry point (kept under its old name so the workflow and docs still work).

Usage: python refresh.py
Runs the validated pipeline in pipeline.py against the repository root. Exits non-zero
only when nothing valid could be built, so the last good build stays published.
"""
import sys
from pathlib import Path

import pipeline

if __name__ == "__main__":
    try:
        summary = pipeline.run(Path(__file__).resolve().parent)
    except pipeline.Quarantine as e:
        print(f"FAILED, keeping the last good build: {e}")
        sys.exit(1)
    for line in summary["periods"]:
        print(line)
    for w in summary["warnings"]:
        print(f"WARNING {w}")
    print(f"Generation {summary['generation']} for {summary['localDay']}; latest {summary['latest']}")
