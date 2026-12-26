import ctypes as c, uuid, sys, os
from pathlib import Path
root=Path(__file__).resolve().parent.parent
link=Path(sys.argv[1])
def guid(s): return c.create_string_buffer(uuid.UUID(s).bytes_le)
ole=c.OleDLL('ole32')
ole.CoInitialize(None)
ptr=c.c_void_p
w=c.c_wchar_p
def method(obj,i,*types):
    fn=c.cast(obj,c.POINTER(c.POINTER(ptr)))[0][i]
    return c.WINFUNCTYPE(c.HRESULT,ptr,*types)(fn)
def new():
    x=ptr()
    ole.CoCreateInstance(guid('00021401-0000-0000-C000-000000000046'),None,1,guid('000214F9-0000-0000-C000-000000000046'),c.byref(x))
    f=ptr()
    method(x,0,ptr,ptr)(x,guid('0000010b-0000-0000-C000-000000000046'),c.byref(f))
    return x,f
x,f=new()
exe=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
args=f'-NoProfile -NonInteractive -WindowStyle Hidden -File "{root / "launcher/Start-SEDE.ps1"}"'
method(x,20,w)(x,str(exe))
method(x,9,w)(x,str(root))
method(x,11,w)(x,args)
method(x,7,w)(x,'SE Design Engine')
method(x,17,w,c.c_int)(x,str(root/'launcher/SEDE.ico'),0)
method(f,6,w,c.c_int)(f,str(link),1)
x,f=new()
method(f,5,w,c.c_int)(f,str(link),0)
for i,expected in [(8,str(root)),(10,args)]:
    buf=c.create_unicode_buffer(2048)
    method(x,i,w,c.c_int)(x,buf,2048)
    assert buf.value==expected
    print(buf.value)
