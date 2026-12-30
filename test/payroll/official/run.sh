#!/bin/sh
# Inside the container, see docs/research/lohn.md 5.3: /in/lib holds the archives, /in/files our files.
cd /in; mkdir -p /tmp/none
ask() { # class path, class of the program, mark, files
  jars=$1; class=$2; mark=$3; shift 3
  list=""; for one in "$@"; do [ -e "$one" ] && list="$list $one"; done
  [ -n "$list" ] && java -Duser.timezone=Europe/Berlin -DPROPERTIES_DIR_PATH=/tmp/none -Dfile.encoding=ISO-8859-1 -Deubp=/in/lib/eubp/eubp_V3.5.0.xml -cp "$jars" /in/Check.java "$class" "$mark" $list 2>&1 | grep -v "^SLF4J\|^log4j:"
}
K=de.deutscherv.gb0500.kernpruefung.verfahren
# The archives of the pension insurance leave out the library that reads XML.
B=/in/lib/jaxb/*
f=files
ask "lib/DUA.jar:$B" $K.deuev.KernpruefungDeuev "" $f/notices-* $f/instant-*
ask "lib/BNA.jar:$B" $K.bna.KernpruefungBna "" $f/statement-*
ask "lib/BNZ.jar" kernpruefung.bnz.KernpruefungBNZImpl "" $f/pensionStatement-*
ask "lib/AAG.jar" de.bitmarckservice.kernpruefung.aag.KernpruefungAAGImpl "" $f/refund-*
ask "lib/EEL.jar" de.aoksystems.da.kernpruefung.eel13.KernpruefungEEL13Impl "" $f/benefit-*
ask "lib/ALG/*:lib/ALG:lib/ALG/data" de.arbeitsagentur.alg.kernpruefung.KernpruefungALG DSAB $f/agency-*
ask "lib/ALG/*:lib/ALG:lib/ALG/data" de.arbeitsagentur.alg.kernpruefung.KernpruefungALG DSNE $f/agency-*
ask "lib/ALG/*:lib/ALG:lib/ALG/data" de.arbeitsagentur.alg.kernpruefung.KernpruefungALG DSEU $f/agency-*
for r in DSKO DSAS DSLN; do ask "lib/UVL/*" de.werum.uvkp.plausi.Kernpruefung$r $r $f/accident*; done
ask "lib/ZMV.jar:$B" de.kbs.kd0020jc.business.kernpruefung.KernpruefungZMVImpl "" $f/pensionNotices-*
ask "lib/A1V.jar:$B" $K.a1.KernpruefungA1 A1A $f/a1-*
ask "lib/XBD.jar:$B" $K.xbd.KernpruefungXBD XBD $f/firm-*
ask "lib/rvBEA.jar:$B" $K.rvbea.KernpruefungRvbea ARV $f/payData-*
ask "lib/EAU.jar" com.vdek.agv.eau.kp.KernpruefungEAUImpl EAU $f/sickNote-*
ask lib xsd lib/KEA/SV_Header_AGTOSV-1.0.1.xsd,lib/KEA/KUG-Basis-Antrag-1.0.2.xsd $f/shortTime-*
cd lib/eubp && ask "tool.jar" euBP "" /in/files/eubp-*
