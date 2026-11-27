import argparse
import csv
import json
import sys
from pathlib import Path
from typing import TextIO

from .streaming import summarize_csv


def main() -> None:
    parser = argparse.ArgumentParser(description="Stream a WorkSphere task activity CSV into a compact report")
    parser.add_argument("input", type=Path, help="Input CSV path")
    parser.add_argument("--format", choices=("json", "csv"), default="json")
    parser.add_argument("--output", type=Path, help="Output path; defaults to stdout")
    args = parser.parse_args()

    try:
        with args.input.open(newline="", encoding="utf-8") as source:
            report = summarize_csv(source)
        if args.output:
            with args.output.open("w", newline="", encoding="utf-8") as target:
                _write_report(target, report, args.format)
        else:
            _write_report(sys.stdout, report, args.format)
    except (OSError, UnicodeError, csv.Error, ValueError) as error:
        parser.error(str(error))


def _write_report(target: TextIO, report: dict[str, object], output_format: str) -> None:
    if output_format == "json":
        json.dump(report, target, indent=2)
        target.write("\n")
        return
    writer = csv.writer(target)
    writer.writerow(("metric", "value"))
    for key, value in report.items():
        writer.writerow((key, json.dumps(value) if isinstance(value, dict) else value))


if __name__ == "__main__":
    main()