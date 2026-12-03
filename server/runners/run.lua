-- Runs one part of a Lua solution against one input file.
--
--   lua5.4 run.lua SolutionFile InputFile Part AnswerFile
--
-- The solution defines global functions part1(input) / part2(input) (or
-- returns a table with them) returning the answer, which is written to
-- AnswerFile (so print stays debug output). Exit codes: 0 answer, 2 no
-- answer (nil), 3 part not defined, 4 error, 5 could not load.

local solution, inputFile, part, answerFile = arg[1], arg[2], arg[3], arg[4]

local chunk, err = loadfile(solution)
if not chunk then
  io.stderr:write(err, "\n")
  os.exit(5)
end
local ok, mod = xpcall(chunk, debug.traceback)
if not ok then
  io.stderr:write(tostring(mod), "\n")
  os.exit(5)
end

local fn = (type(mod) == "table" and mod[part]) or _G[part]
if type(fn) ~= "function" then
  io.stderr:write(part, " is not defined (function ", part, "(input) … end)\n")
  os.exit(3)
end

local f = assert(io.open(inputFile, "rb"))
local input = f:read("a")
f:close()

local t0 = os.clock()
local ok2, answer = xpcall(fn, debug.traceback, input)
if not ok2 then
  io.stderr:write(tostring(answer), "\n")
  os.exit(4)
end
if answer == nil then
  io.stderr:write(part, " returned nil\n")
  os.exit(2)
end
io.stderr:write(string.format("\n%% %s: %.3f s cpu\n", part, os.clock() - t0))

-- integers stored as floats (e.g. after /) print as "12.0": print them as integers
if math.type(answer) == "float" and answer == math.floor(answer) and math.abs(answer) < 2^63 then
  answer = math.tointeger(answer)
end
local out = assert(io.open(answerFile, "wb"))
out:write(tostring(answer))
out:close()
