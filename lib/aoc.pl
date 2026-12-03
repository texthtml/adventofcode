:- module(aoc, [
       lines/2,          % +Input, -Lines           non-empty-trailing list of strings
       blocks/2,         % +Input, -Blocks          paragraphs separated by blank lines
       ints/2,           % +String, -Ints           every (signed) integer in the string
       nats/2,           % +String, -Nats           every unsigned integer ("1-3" -> [1,3])
       words/2,         % +String, -Words          whitespace separated strings
       split/3,          % +String, +Sep, -Parts    split on separator chars, trimmed
       grid/2,           % +Input, -Rows            list of rows, each a list of chars
       grid_cells/2,     % +Input, -Cells           list of cell(X,Y,Char), X/Y from 0
       sum/2,            % +List, -Sum              alias of sum_list/2
       product/2,        % +List, -Product
       transpose/2       % +Matrix, -Transposed     (re-exported from clpfd)
   ]).

:- use_module(library(clpfd), [transpose/2]).
:- use_module(library(dcg/basics)).

%! lines(+Input:string, -Lines:list(string)) is det.
lines(Input, Lines) :-
    split_string(Input, "\n", "\r", L0),
    drop_trailing_empty(L0, Lines).

drop_trailing_empty(L0, L) :-
    reverse(L0, R0),
    drop_empty_prefix(R0, R),
    reverse(R, L).
drop_empty_prefix([""|T], R) :- !, drop_empty_prefix(T, R).
drop_empty_prefix(L, L).

%! blocks(+Input:string, -Blocks:list(list(string))) is det.
%  Groups of lines separated by one or more blank lines.
blocks(Input, Blocks) :-
    lines(Input, Lines),
    group_blocks(Lines, Blocks).

group_blocks(Lines, Blocks) :-
    skip_blank(Lines, L1),
    (   L1 == []
    ->  Blocks = []
    ;   take_block(L1, B, Rest),
        Blocks = [B|Bs],
        group_blocks(Rest, Bs)
    ).

take_block([], [], []).
take_block([L|Ls], [], [L|Ls]) :- L == "", !.
take_block([L|Ls], [L|B], Rest) :- take_block(Ls, B, Rest).

skip_blank([""|T], R) :- !, skip_blank(T, R).
skip_blank(L, L).

%! ints(+String, -Ints:list(integer)) is det.
ints(String, Ints) :-
    string_codes(String, Codes),
    phrase(ints_(Ints), Codes).

ints_([I|Is]) --> skip_to_int, integer(I), !, ints_(Is).
ints_([]) --> remainder(_).

skip_to_int, [C] --> [C], { code_type(C, digit) }, !.
skip_to_int, "-", [C] --> "-", [C], { code_type(C, digit) }, !.
skip_to_int --> [_], skip_to_int.

%! nats(+String, -Nats:list(integer)) is det.
%  Like ints/2 but ignores minus signs, so "1-3" gives [1,3].
nats(String, Nats) :-
    string_codes(String, Codes),
    phrase(nats_(Nats), Codes).

nats_([N|Ns]) --> skip_to_digit, digits([D|Ds]), !, { number_codes(N, [D|Ds]) }, nats_(Ns).
nats_([]) --> remainder(_).

skip_to_digit, [C] --> [C], { code_type(C, digit) }, !.
skip_to_digit --> [_], skip_to_digit.

%! words(+String, -Words:list(string)) is det.
words(String, Words) :-
    split_string(String, " \t\n\r", " \t\n\r", W0),
    exclude(==(""), W0, Words).

%! split(+String, +SepChars, -Parts:list(string)) is det.
split(String, Sep, Parts) :-
    split_string(String, Sep, " \t\r\n", Parts).

%! grid(+Input, -Rows:list(list(char))) is det.
grid(Input, Rows) :-
    lines(Input, Lines),
    maplist(string_chars, Lines, Rows).

%! grid_cells(+Input, -Cells:list(cell(X,Y,Char))) is det.
grid_cells(Input, Cells) :-
    grid(Input, Rows),
    findall(cell(X, Y, C),
            ( nth0(Y, Rows, Row), nth0(X, Row, C) ),
            Cells).

sum(L, S) :- sum_list(L, S).

product(L, P) :- foldl([X, A0, A]>>(A is A0 * X), L, 1, P).
