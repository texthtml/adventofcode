-- Advent of Code 2026 — Day {{DAY}}{{TITLE}}
--
-- part1(input) / part2(input): input is the whole input file as a string;
-- return the answer. print goes to the "output" panel, only the returned
-- value is compared.

function part1(input)
  local count = 0
  for _ in input:gmatch("[^\n]+") do
    count = count + 1
  end
  return count
end

-- function part2(input)
-- end
