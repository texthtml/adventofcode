% Runs one part of one solution against one input file.
%
%   swipl run.pl -- SolutionFile InputFile Part AnswerFile
%
% The solution must define Part/2 (part1/2 or part2/2): part1(+Input, -Answer)
% where Input is the whole input file as a string. The answer is written to
% AnswerFile (so anything the solution prints to stdout stays debug output).
%
% Exit codes: 0 answer found, 2 goal failed, 3 part not defined,
%             4 exception, 5 could not load solution.

:- initialization(main, main).

:- prolog_load_context(directory, Dir),
   atom_concat(Dir, '/../../lib', Lib),
   absolute_file_name(Lib, LibAbs),
   asserta(user:file_search_path(library, LibAbs)).

main :-
    current_prolog_flag(argv, Argv),
    (   Argv = [SolFile, InputFile, PartAtom, AnswerFile]
    ->  true
    ;   format(user_error, "usage: runner.pl Solution Input Part AnswerFile~n", []),
        halt(1)
    ),
    % Syntax errors etc. are printed rather than thrown: count them.
    asserta((user:message_hook(_, error, _) :- flag(aoc_load_errors, N, N+1), fail)),
    (   catch(load_files(user:SolFile, [if(true)]), E, (print_message(error, E), fail)),
        flag(aoc_load_errors, 0, 0)
    ->  true
    ;   halt(5)
    ),
    (   current_predicate(user:PartAtom/2)
    ->  true
    ;   format(user_error, "~w/2 is not defined~n", [PartAtom]),
        halt(3)
    ),
    read_file_to_string(InputFile, Input, []),
    Goal =.. [PartAtom, Input, Answer],
    statistics(cputime, T0),
    (   catch(user:Goal, Err, (print_message(error, Err), halt(4)))
    ->  statistics(cputime, T1),
        T is T1 - T0,
        format(user_error, "~n% ~w: ~3f s cpu~n", [PartAtom, T]),
        setup_call_cleanup(
            open(AnswerFile, write, S),
            print_answer(S, Answer),
            close(S)),
        halt(0)
    ;   format(user_error, "~w failed~n", [PartAtom]),
        halt(2)
    ).

print_answer(S, Answer) :-
    (   var(Answer)  -> format(S, "_ (unbound)", [])
    ;   string(Answer) -> format(S, "~s", [Answer])
    ;   format(S, "~w", [Answer])
    ).
