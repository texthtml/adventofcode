% Advent of Code 2026 — Day {{DAY}}{{TITLE}}
%
% part1(+Input, -Answer) / part2(+Input, -Answer)
% Input is the whole input file as a string. Anything you print goes to the
% "output" panel; only Answer is compared with the expected value.
%
% Helpers from lib/aoc.pl: lines/2, blocks/2, ints/2, nats/2, words/2, split/3,
% grid/2, grid_cells/2, sum/2, product/2, transpose/2.

:- use_module(library(aoc)).
:- use_module(library(dcg/basics)).
:- use_module(library(apply)).
:- use_module(library(lists)).
:- use_module(library(yall)).

part1(Input, Answer) :-
    lines(Input, Lines),
    length(Lines, Answer).

% part2(Input, Answer) :-
%     true.
