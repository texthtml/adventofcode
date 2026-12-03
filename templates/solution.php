<?php
// Advent of Code 2026 — Day {{DAY}}{{TITLE}}
//
// part1($input) / part2($input): $input is the whole input file as a string;
// return the answer. echo/var_dump go to the "output" panel, only the
// returned value is compared.

function part1(string $input): int|string
{
    $lines = explode("\n", rtrim($input, "\n"));
    return count($lines);
}

// function part2(string $input): int|string
// {
// }
