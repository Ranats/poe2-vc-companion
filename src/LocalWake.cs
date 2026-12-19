using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Globalization;
using System.Speech.AudioFormat;
using System.Speech.Recognition;
using System.Speech.Synthesis;

using System.Text;

class LocalWake {
    static readonly SpeechAudioFormatInfo fmt = new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono);
    static SpeechRecognitionEngine engine;
    static void Init() {
        var ja = new CultureInfo("ja-JP");
        engine = new SpeechRecognitionEngine(ja);
        var names = new Choices("ルティア","ミミック","ジーピーティー","ジーピーティ","ジピティ");
        var prefix = new GrammarBuilder {Culture=ja};
        prefix.Append(names);
        var tail = new GrammarBuilder {Culture=ja};
        tail.AppendDictation();
        prefix.Append(tail,0,1);
        engine.LoadGrammar(new Grammar(prefix){Name="wake",Priority=20});
        engine.LoadGrammar(new DictationGrammar(){Name="other"});
    }
    static string Detect(byte[] data, bool retry=true) {
        using(var audio = new MemoryStream(data)) {
            engine.SetInputToAudioStream(audio,fmt);
            RecognitionResult r;
            try { r=engine.Recognize(); }
            finally { engine.SetInputToNull(); }
            if(r!=null && r.Words.Count>0) {
                if(r.Grammar.Name=="wake" && r.Words[0].Confidence>=0.20)
                    return System.Text.RegularExpressions.Regex.Replace(r.Text,"^(ジーピーティー?|ジピティ)","ジーピーティー");
                if(r.Text.StartsWith("GPT",StringComparison.OrdinalIgnoreCase))
                    return "ジーピーティー"+r.Text.Substring(3);
                if(r.Grammar.Name!="wake" && data.Length>48000) return "-";
            }
            if(!retry || data.Length<4) return "-";
            // A second, slightly slower pass on short or uncertain utterances only.
            var slower=new byte[(data.Length/2*108/100)*2];
            for(int i=0;i<slower.Length/2;i++) {
                int j=i*100/108*2;
                slower[2*i]=data[j];
                slower[2*i+1]=data[j+1];
            }
            return Detect(slower,false);
        }
    }
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd,int id,uint modifiers,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd,int id);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg,IntPtr hwnd,uint min,uint max);
    [StructLayout(LayoutKind.Sequential)]
    struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x,y; public uint extra; }
    static void Hotkey(string key, bool snapshot) {
        uint modifiers = key=="F8"?0u:key=="Ctrl+Shift+L"?6u:3u;
        // MOD_NOREPEAT prevents a held key from triggering a capture loop.
        bool talk=key!="off" && RegisterHotKey(IntPtr.Zero,1,modifiers|0x4000u,key=="F8"?0x77u:0x4cu);
        bool photo=snapshot && RegisterHotKey(IntPtr.Zero,2,0x4000u,0x78u);
        if(key!="off") Console.WriteLine(talk?"registered":"conflict");
        if(snapshot) Console.WriteLine(photo?"snapshot-registered":"snapshot-conflict");
        if(!talk && !photo) return;
        try {
            MSG msg;
            while(GetMessage(out msg,IntPtr.Zero,0,0)>0) {
                if(msg.message!=0x312) continue;
                if(talk && msg.wParam.ToUInt32()==1) Console.WriteLine("key");
                if(photo && msg.wParam.ToUInt32()==2) Console.WriteLine("snapshot");
            }
        } finally {
            if(talk) UnregisterHotKey(IntPtr.Zero,1);
            if(photo) UnregisterHotKey(IntPtr.Zero,2);
        }
    }
    static void Main(string[] args) {
        Console.OutputEncoding=new UTF8Encoding(false);
        if(args.Length>0 && args[0]=="samples") { Samples(); return; }
        bool snapshot=args.Length>1 && args[1]=="F9";
        if(args.Length>0 && (args[0]!="off" || snapshot))
            new Thread(()=>Hotkey(args[0],snapshot)){IsBackground=true}.Start();
        if(args.Length<3 || args[2]!="no-wake") {
            try { Init(); Console.WriteLine("ready"); }
            catch { engine=null; Console.WriteLine("unavailable"); }
        }
        string line;
        while((line=Console.ReadLine())!=null) {
            if(line=="start" || line=="stop" || line=="busy") {
                int hz=line=="start"?880:line=="stop"?440:240;
                ThreadPool.QueueUserWorkItem(_=>{try{Console.Beep(hz,85);}catch{}});
                continue;
            }
            int split=line.IndexOf(' '),seq;
            if(split<1 || !int.TryParse(line.Substring(0,split),out seq)) continue;
            try {
                var data=Convert.FromBase64String(line.Substring(split+1));
                string result=Detect(data);
                Console.WriteLine(seq+" "+result);
            } catch { Console.WriteLine(seq+" error"); }
        }
        if(engine!=null) engine.Dispose();
    }
    static void Samples() {
        using(var tts=new SpeechSynthesizer()) {
            tts.SelectVoiceByHints(VoiceGender.NotSet,VoiceAge.NotSet,0,new CultureInfo("ja-JP"));
            var output=new SpeechAudioFormatInfo(48000,AudioBitsPerSample.Sixteen,AudioChannel.Stereo);
            foreach(var rate in new[]{0,-2,2}) {
                tts.Rate=rate;
                foreach(var s in new[]{"ルティア","ミミック","ジーピーティー","ルティア、聞こえてる？","ミミック、この装備どう？","ジーピーティー、この指輪を見て","ティア","ミミ","このティアいくつ？","こんにちは","ちょっと待って","レベル7のスキルジェム","このアイテム売れる？","今の見えた？","オッケー","ありがとう","ミミックの倒し方","クリティカル","ルビー","メディア"}) {
                    using(var mem=new MemoryStream()) {
                        tts.SetOutputToAudioStream(mem,output);
                        tts.Speak(s);
                        tts.SetOutputToNull();
                        Console.WriteLine(rate+" "+s+" "+Convert.ToBase64String(mem.ToArray()));
                    }
                }
            }
        }
    }
}
