# compare.sh <loft> <place>: today's way and the new one, in each direction
set -e; L=$1; W=$2; H=$(dirname "$0"); rm -rf $W; mkdir -p $W; python3 $H/make.py $W/from
python3 $H/look.py $W/from > $W/from.txt; echo "entries: $(wc -l < $W/from.txt), as user $(id -u)"
tar -czf $W/old.tgz -C $W/from . || true
python3 $H/talk.py $L pack $W/from $W/new.tgz
for a in old new; do for b in old new; do t=$W/$a-$b; mkdir -p $t
 if [ $b = old ]; then tar -xzpPf $W/$a.tgz -C $t || echo "tar ended with $?"; else python3 $H/talk.py $L unpack $t $W/$a.tgz; fi
 python3 $H/look.py $t > $t.txt; echo "packed by $a, unpacked by $b: $(diff $W/from.txt $t.txt | grep -c '^[<>]') lines differ"; diff $W/from.txt $t.txt | head -12 || true; done; done
