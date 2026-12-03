// Harness for Rust solutions: server.js compiles it with `rustc -O`, with
// {{SOLUTION}} replaced by the path of the day's solution.rs.
//
//   ./binary InputFile Part AnswerFile
//
// The solution defines `pub fn part1(input: &str) -> impl Display` (and
// part2); the answer is written to AnswerFile (so println! stays debug
// output). Exit codes: 0 answer, 3 part not implemented (todo!()),
// 4 panic. Compile errors are reported by the server (5).
#[path = "{{SOLUTION}}"]
#[allow(dead_code)]
mod solution;

use std::{env, fs, panic, process, time::Instant};

fn main() {
    let args: Vec<String> = env::args().collect();
    let (input_file, part, answer_file) = (&args[1], args[2].as_str(), &args[3]);
    let input = fs::read_to_string(input_file).expect("cannot read the input file");
    let t0 = Instant::now();
    let result = panic::catch_unwind(|| match part {
        "part1" => solution::part1(&input).to_string(),
        "part2" => solution::part2(&input).to_string(),
        _ => unreachable!("unknown part {part}"),
    });
    match result {
        Ok(answer) => {
            eprintln!("\n% {part}: {:.3} s", t0.elapsed().as_secs_f64());
            fs::write(answer_file, answer).expect("cannot write the answer");
        }
        Err(e) => {
            let msg = e
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| e.downcast_ref::<String>().cloned())
                .unwrap_or_default();
            if msg.starts_with("not yet implemented") || msg.starts_with("not implemented") {
                process::exit(3);
            }
            process::exit(4);
        }
    }
}
