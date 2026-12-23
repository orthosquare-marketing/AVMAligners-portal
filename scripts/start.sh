#!/bin/sh
# How the portal starts in a container.
#
# It exists for one reason: the sample data has to be loadable into the
# hosted database, and that database is only reachable from inside the
# container. The alternatives were worse — a route in the portal that writes
# demo records (which somebody presses later, when the data is real), or
# carrying the connection string out of the host to run the script somewhere
# else. A connection string that never leaves the machine it belongs to
# cannot be leaked by anybody, including by accident.
#
# Set SEED_DEMO in the host's environment, deploy, watch the log, then take
# the variable away again. Nothing in the portal itself can trigger it, so
# there is no button for anybody to press by mistake.
#
#   yes      write the sample data
#   anyway   the same, past the refusal to write beside real records
#   rebuild  remove, seed, issue the demo logins and attach — the whole demo
#            from nothing, for a database whose sample data is half-written
#   logins   a demo login per role nobody holds, then attach — needs
#            DEMO_PASSWORD in the environment, which is never printed
#   attach   hand the sample data already here to the logins that exist now
#   remove   take the sample data out again
#   engagements  move accounts written before 06-12-2026 onto the
#            engagements model — not sample data, but the same reason: the
#            hosted database is only reachable from inside the container
#   oemboxes     split the OEM price lists by box way, at Gaurav's premium —
#            without it every sale to an OEM partner is refused, because the
#            till looks for the list matching the account's own box way
#   fillproducts put every product on every live price list, at ₹1 where it
#            is missing — a product not on a list cannot be sold at all
#   testlist     print every record, changing nothing — what the next three
#                are decided from
#   testlabel    put "Test" on the sample records, and on any TEST_LABEL
#                names, then print the same list
#   testpreview  say what deleting the TEST_DELETE references would take out
#   testdelete   take it out. Refuses whole if anything kept points at it
#
# The seeding never stops the portal from starting. A portal that will not
# come up because its sample data failed is a worse outcome than a portal
# with no sample data in it.

set -e

if [ "$SEED_DEMO" = "yes" ]; then
  echo "SEED_DEMO=yes — loading the sample data before starting."
  node scripts/demo-data.mjs --yes || echo "Sample data did not load. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "anyway" ]; then
  # The same thing, past the refusal to write sample data beside records
  # that are not sample data. It is a separate word rather than a flag on
  # "yes" so that nobody reaches it by not reading: a person who types this
  # has been told what is in the database and decided it is not the one that
  # will hold real cases.
  echo "SEED_DEMO=anyway — loading the sample data even though this database is not empty."
  node scripts/demo-data.mjs --yes --anyway || echo "Sample data did not load. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "rebuild" ]; then
  # The whole demo, from nothing, in one deploy.
  #
  # It exists because a seed that stopped partway cannot be repaired by any
  # of the other words: --yes refuses to run beside sample data that is
  # already here, and --attach can only hand out records that exist. The
  # database this runs against holds demo records and nothing that matters,
  # which is the only condition under which throwing them away is cheap.
  #
  # Four separate runs rather than one clever one, because each of these is
  # already understood and tested on its own, and a new mode that did all
  # four would be a fifth thing to be wrong.
  echo "SEED_DEMO=rebuild — taking the sample data out and writing all of it again."
  node scripts/demo-data.mjs --remove || echo "Remove did not finish. Carrying on."
  node scripts/demo-data.mjs --yes --anyway || echo "Seed did not finish. Carrying on."
  node scripts/demo-data.mjs --logins --attach || echo "Logins did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "logins" ]; then
  # A login for every role nobody holds, and then the sample data handed to
  # them — one deploy rather than two, because the second is useless without
  # the first. DEMO_PASSWORD has to be in the environment too; it is never
  # printed, and both variables come out again afterwards.
  echo "SEED_DEMO=logins — issuing a demo login per empty role, then attaching the sample data."
  node scripts/demo-data.mjs --logins --attach || echo "Demo logins did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
  echo "DEMO_PASSWORD can stay: nothing reads it unless SEED_DEMO is set, and it is"
  echo "the only place the demo logins' password is written down."
elif [ "$SEED_DEMO" = "attach" ]; then
  # The sample data is already here, but a login made since it was written
  # owns none of it and opens onto an empty portal. This hands what is here
  # to the logins that exist now. It writes nothing new, so unlike the two
  # above it is safe to run as often as you like — every new login is a
  # reason to.
  echo "SEED_DEMO=attach — handing the sample data to the logins that exist now."
  node scripts/demo-data.mjs --attach || echo "Re-attach did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "engagements" ]; then
  # Not sample data at all, but it belongs here for the same reason as the
  # rest: the script has to reach the hosted database, and that database is
  # only reachable from inside the container.
  #
  # Moves accounts written before 06-12-2026 onto the engagements model —
  # the ones still carrying `type`, `box_level` or `white_label`, which the
  # schema no longer declares and so can no longer be saved. It says what it
  # would change first, then changes it, and reads every moved row back
  # through the model to prove it validates. Running it twice is harmless:
  # an account already moved is skipped.
  echo "SEED_DEMO=engagements — moving accounts onto the engagements model."
  node scripts/partner-engagements.mjs --check || echo "The check did not finish. Carrying on."
  node scripts/partner-engagements.mjs || echo "The move did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "oemboxes" ]; then
  # Gaurav's OEM premium of 06-12-2026: ₹770 on a plain box, ₹805 printed,
  # ₹805 custom. Each box way is its own price list now, and the lists on
  # this database name no box way — so the till matches none of them and
  # every OEM sale is refused. This writes the three and supersedes the old
  # one, deriving each rate from the live distributor list rather than from a
  # figure typed here.
  #
  # Here for the same reason as `engagements`: the script has to reach the
  # hosted database, and that database is only reachable from inside the
  # container. It says what it would change first, then changes it, then
  # prints whether an OEM can be sold to on each box way — which is the
  # question it exists to answer.
  echo "SEED_DEMO=oemboxes — splitting the OEM price lists by box way."
  node scripts/oem-box-prices.mjs --check || echo "The check did not finish. Carrying on."
  node scripts/oem-box-prices.mjs || echo "The split did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "fillproducts" ]; then
  # A list written before 06-12-2026 carries one rate — the aligner — because
  # that was the only thing a price list held. A product missing from a list
  # cannot be sold off it at all, and the only sign is a sale refused with
  # "treatment_plan is not on price list Distributor — full supply 2026", long
  # after anybody remembers why.
  #
  # Adds what is missing at ₹1, the placeholder Gaurav asked for, and changes
  # no rate that already exists.
  echo "SEED_DEMO=fillproducts — putting every product on every live price list."
  node scripts/fill-price-list-products.mjs --check || echo "The check did not finish. Carrying on."
  node scripts/fill-price-list-products.mjs || echo "The fill did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next deploy does not run it again."
elif [ "$SEED_DEMO" = "testlist" ] || [ "$SEED_DEMO" = "testlabel" ] \
  || [ "$SEED_DEMO" = "testpreview" ] || [ "$SEED_DEMO" = "testdelete" ]; then
  # testlabel becomes --label, and so on: one word here, one mode there.
  echo "SEED_DEMO=$SEED_DEMO — tidying the test data."
  node scripts/test-data.mjs "--${SEED_DEMO#test}" || echo "That did not finish. Starting anyway."
  echo "Take SEED_DEMO out of the environment now, so the next start does not run it again."
elif [ "$SEED_DEMO" = "remove" ]; then
  echo "SEED_DEMO=remove — taking the sample data out before starting."
  node scripts/demo-data.mjs --remove || echo "Sample data did not come out. Starting anyway."
  echo "Register rows stay: they are append-only and always were."
fi

exec node packages/api/src/server.js
