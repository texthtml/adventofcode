<?php
// Runs one part of a PHP solution against one input file.
//
//   php run.php SolutionFile InputFile Part AnswerFile
//
// The solution defines functions part1(string $input) / part2(string $input)
// returning the answer, which is written to AnswerFile (so echo stays debug
// output). Exit codes: 0 answer, 2 no answer (null), 3 part not defined,
// 4 exception, 5 could not load.

[, $solution, $inputFile, $part, $answerFile] = $argv;

try {
    require $solution;
} catch (Throwable $e) {
    fwrite(STDERR, sprintf("PHP %s: %s in %s on line %d\n", get_class($e), $e->getMessage(), $e->getFile(), $e->getLine()));
    exit(5);
}
if (!function_exists($part)) {
    fwrite(STDERR, "$part() is not defined (function $part(string \$input) { … })\n");
    exit(3);
}

$input = file_get_contents($inputFile);
$t0 = hrtime(true);
try {
    $answer = $part($input);
} catch (Throwable $e) {
    fwrite(STDERR, "$e\n");
    exit(4);
}
$secs = (hrtime(true) - $t0) / 1e9;
if ($answer === null) {
    fwrite(STDERR, "$part returned null\n");
    exit(2);
}
fwrite(STDERR, sprintf("\n%% %s: %.3f s\n", $part, $secs));
file_put_contents($answerFile, is_bool($answer) ? var_export($answer, true) : (string) $answer);
