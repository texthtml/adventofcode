#!/usr/bin/env bash
# Runs one part of a Bash solution against one input file.
#
#   bash run.sh SolutionFile InputFile Part AnswerFile
#
# The solution defines functions part1 / part2 that read the input on stdin
# and print the answer on stdout (so debug output must go to stderr: >&2).
# Exit codes: 0 answer, 2 no answer (empty output), 3 part not defined,
# 4 error (non-zero status), 5 could not load.

solution=$1 input=$2 part=$3 answer_file=$4

bash -n "$solution" || exit 5
# shellcheck source=/dev/null
source "$solution" || exit 5

if ! declare -F "$part" >/dev/null; then
  echo "$part is not defined ($part() { …; })" >&2
  exit 3
fi

start=$EPOCHREALTIME
answer=$("$part" < "$input")
status=$?
end=$EPOCHREALTIME
if (( status != 0 )); then
  echo "$part exited with status $status" >&2
  exit 4
fi
if [[ -z $answer ]]; then
  echo "$part printed nothing" >&2
  exit 2
fi
us=$(( ${end/[.,]/} - ${start/[.,]/} ))
printf '\n%% %s: %d.%03d s\n' "$part" $(( us / 1000000 )) $(( us / 1000 % 1000 )) >&2
printf '%s' "$answer" > "$answer_file"
