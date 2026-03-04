import pathlib

# Patch motor_listener.py - add close() method
f = pathlib.Path('motor_listener.py')
txt = f.read_text()
if 'def close' not in txt:
    close_method = (
        '    def close(self):\n'
        '        self.stop()\n'
        '        for pin in self.dir_pins.values(): pin.close()\n'
        '        for pin in self.pul_pins.values(): pin.close()\n\n'
    )
    txt = txt.replace('    def _motor_loop', close_method + '    def _motor_loop')
    f.write_text(txt)
    print('motor_listener.py patched')
else:
    print('motor_listener.py already patched')

# Patch main.py - add try/finally for GPIO cleanup
f2 = pathlib.Path('main.py')
txt2 = f2.read_text()
if 'finally' not in txt2:
    old = '    while shared_state.running:\n        start_bt_server(controller)'
    new = '    try:\n        while shared_state.running:\n            start_bt_server(controller)\n    finally:\n        controller.close()'
    txt2 = txt2.replace(old, new)
    f2.write_text(txt2)
    print('main.py patched')
else:
    print('main.py already patched')
