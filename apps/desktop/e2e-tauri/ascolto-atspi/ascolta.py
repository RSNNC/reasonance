#!/usr/bin/python3
# #379: ascolta gli eventi di accessibilità (AT-SPI) che l'app vera manda ai lettori di schermo: il testo inserito, e se
# sta in una regione viva (container-live). È ciò che Orca riceve per decidere che cosa dire.
import sys
import time
import pyatspi

uscita = open(sys.argv[1], 'w', buffering=1)


def attributi(obj):
    try:
        return dict(a.split(':', 1) for a in obj.getAttributes() if ':' in a)
    except Exception:
        return {}


def vivo(obj):
    """La regione viva più vicina, salendo: (politeness, ruolo) o None."""
    o = obj
    for _ in range(40):
        if o is None:
            return None
        a = attributi(o)
        if 'container-live' in a:
            return a.get('container-live')
        if 'live' in a:
            return a.get('live')
        try:
            o = o.parent
        except Exception:
            return None
    return None


def evento(e):
    try:
        if e.type.startswith('object:children-changed'):
            figlio = e.any_data
            try:
                testo = (figlio.name or '') + ' ' + (figlio.queryText().getText(0, -1) if figlio else '')
            except Exception:
                testo = getattr(figlio, 'name', '') or ''
        else:
            testo = e.any_data if isinstance(e.any_data, str) else ''
        if not testo.strip():
            return
        ruolo = e.source.getRoleName()
        uscita.write(f'{time.time():.2f}\t{e.type}\tlive={vivo(e.source)}\truolo={ruolo}\t{testo.strip()[:160]}\n')
    except Exception as x:
        uscita.write(f'errore {x}\n')


def fuoco(e):
    try:
        if e.detail1 != 1:
            return
        uscita.write(f'{time.time():.2f}\tFUOCO\truolo={e.source.getRoleName()}\t{e.source.name}\n')
    except Exception as x:
        uscita.write(f'errore fuoco {x}\n')


pyatspi.Registry.registerEventListener(
    evento, 'object:text-changed:insert', 'object:announcement', 'object:children-changed:add'
)
pyatspi.Registry.registerEventListener(fuoco, 'object:state-changed:focused')


def esplora(obj, profondita=0):
    # come fa un lettore di schermo: WebKitGTK costruisce l'albero (e manda gli eventi) quando qualcuno lo guarda
    if profondita > 40 or obj is None:
        return 0
    n = 1
    try:
        for i in range(obj.childCount):
            n += esplora(obj.getChildAtIndex(i), profondita + 1)
    except Exception:
        pass
    return n


from gi.repository import GLib


def giro():
    try:
        desktop = pyatspi.Registry.getDesktop(0)
        tot = 0
        for i in range(desktop.childCount):
            app = desktop.getChildAtIndex(i)
            if app is not None:
                tot += esplora(app)
        uscita.write(f'# esplorati {tot}\n')
    except Exception as x:
        uscita.write(f'# errore esplorando {x}\n')
    return True


GLib.timeout_add(1500, giro)
uscita.write('in ascolto\n')
pyatspi.Registry.start()
