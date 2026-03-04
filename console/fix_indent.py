import pathlib, re

f = pathlib.Path('motor_listener.py')
txt = f.read_text()

# The _motor_loop definition ended up indented inside close() — fix it
# Replace the indented "def _motor_loop" (8 spaces) back to 4 spaces (class level)
fixed = txt.replace('        def _motor_loop(', '    def _motor_loop(')
if fixed != txt:
    f.write_text(fixed)
    print('Fixed: _motor_loop un-nested from close()')
else:
    print('No fix needed')

# Verify syntax
import py_compile, sys
try:
    py_compile.compile('motor_listener.py', doraise=True)
    print('Syntax OK')
except py_compile.PyCompileError as e:
    print('Syntax error:', e)
