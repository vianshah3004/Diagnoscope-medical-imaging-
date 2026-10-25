import React, { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Activity, X, AlertCircle } from 'lucide-react';
import './AntiGravityAssistant.css';

const AntiGravityAssistant = ({ onCommand, onStateChange }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [isListening, setIsListening] = useState(false);
    const [transcript, setTranscript] = useState('');
    const [feedback, setFeedback] = useState('Ready');
    const [isSupported, setIsSupported] = useState(true);

    // Refs to break closures and persist instances
    const recognitionRef = useRef(null);
    const synthRef = useRef(typeof window !== 'undefined' ? window.speechSynthesis : null);
    const isOpenRef = useRef(false);
    const shouldRestartRef = useRef(false);
    const hasFatalErrorRef = useRef(false);
    const restartTimeoutRef = useRef(null);
    const isFirstMount = useRef(true);
    const isSpeakingRef = useRef(false);

    // Sync Ref with State
    useEffect(() => { 
        isOpenRef.current = isOpen; 
    }, [isOpen]);

    const speak = (text) => {
        if (synthRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
            try {
                synthRef.current.cancel();
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.rate = 1.0;
                utterance.pitch = 1.0;
                utterance.onstart = () => { isSpeakingRef.current = true; };
                utterance.onend = () => { isSpeakingRef.current = false; };
                utterance.onerror = () => { isSpeakingRef.current = false; };
                synthRef.current.speak(utterance);
            } catch (e) {
                console.warn("Speech synthesis warning:", e);
                isSpeakingRef.current = false;
            }
        }
    };

    // 1. Initialize Speech Recognition ONCE on mount
    useEffect(() => {
        const SpeechRecognition = typeof window !== 'undefined' 
            ? (window.SpeechRecognition || window.webkitSpeechRecognition) 
            : null;

        if (!SpeechRecognition) {
            setIsSupported(false);
            setFeedback('Web Speech not supported in this browser. Please use Chrome or Edge.');
            return;
        }

        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = 'en-US';

        recognition.onstart = () => {
            console.log("Voice: Recognition Started");
            setIsListening(true);
            hasFatalErrorRef.current = false;
            setFeedback('Listening for commands...');
        };

        recognition.onerror = (event) => {
            console.warn("Voice Recognition Error:", event.error);
            const err = event.error;

            if (err === 'not-allowed') {
                hasFatalErrorRef.current = true;
                shouldRestartRef.current = false;
                setIsListening(false);
                setFeedback('Mic blocked. Please allow microphone permission in browser.');
                speak('Microphone access was denied. Please allow microphone permissions.');
            } else if (err === 'service-not-allowed') {
                hasFatalErrorRef.current = true;
                shouldRestartRef.current = false;
                setIsListening(false);
                setFeedback('Speech service blocked (check Brave shields or connection).');
            } else if (err === 'audio-capture') {
                hasFatalErrorRef.current = true;
                shouldRestartRef.current = false;
                setIsListening(false);
                setFeedback('No microphone detected. Check your audio input device.');
            } else if (err === 'network') {
                hasFatalErrorRef.current = true;
                shouldRestartRef.current = false;
                setIsListening(false);
                setFeedback('Network error reaching speech recognition service.');
            } else if (err === 'no-speech') {
                // Non-fatal: timeout because user paused
                setFeedback('Listening... (speak a command)');
            } else if (err === 'aborted') {
                console.log("Voice Recognition aborted.");
            } else {
                setFeedback(`Error: ${err}`);
            }
        };

        recognition.onend = () => {
            console.log("Voice: Recognition Ended");
            setIsListening(false);

            // Only auto-restart if still open, user hasn't closed it, and no fatal error occurred
            if (isOpenRef.current && shouldRestartRef.current && !hasFatalErrorRef.current) {
                if (restartTimeoutRef.current) clearTimeout(restartTimeoutRef.current);
                restartTimeoutRef.current = setTimeout(() => {
                    if (isOpenRef.current && shouldRestartRef.current && !hasFatalErrorRef.current) {
                        try {
                            console.log("Voice: Auto-restarting recognition session...");
                            recognition.start();
                        } catch (e) {
                            if (e.name !== 'InvalidStateError') {
                                console.warn("Auto-restart error:", e);
                            }
                        }
                    }
                }, 350);
            } else if (!hasFatalErrorRef.current) {
                setFeedback('Paused');
            }
        };

        recognition.onresult = (event) => {
            // Avoid capturing the assistant's own synthesized voice feedback
            if (isSpeakingRef.current) return;

            let interimTranscript = '';
            let finalTranscript = '';

            for (let i = event.resultIndex; i < event.results.length; ++i) {
                if (event.results[i].isFinal) {
                    finalTranscript += event.results[i][0].transcript;
                    processCommand(finalTranscript);
                } else {
                    interimTranscript += event.results[i][0].transcript;
                }
            }
            setTranscript(interimTranscript || finalTranscript);
        };

        recognitionRef.current = recognition;

        return () => {
            shouldRestartRef.current = false;
            if (restartTimeoutRef.current) {
                clearTimeout(restartTimeoutRef.current);
            }
            if (recognitionRef.current) {
                try {
                    recognitionRef.current.abort();
                } catch (e) {}
            }
            if (synthRef.current) {
                try {
                    synthRef.current.cancel();
                } catch (e) {}
            }
        };
    }, []);

    // 2. Manage Start/Stop based on isOpen state (skip on first mount)
    useEffect(() => {
        if (isFirstMount.current) {
            isFirstMount.current = false;
            return;
        }

        const recognition = recognitionRef.current;
        if (!recognition) return;

        if (isOpen) {
            hasFatalErrorRef.current = false;
            shouldRestartRef.current = true;
            setTranscript('');
            setFeedback('Initializing microphone...');

            try {
                recognition.start();
                speak('Voice assistant activated.');
            } catch (e) {
                if (e.name !== 'InvalidStateError') {
                    console.warn("Recognition start warning:", e);
                }
                setIsListening(true);
            }
        } else {
            shouldRestartRef.current = false;
            if (restartTimeoutRef.current) {
                clearTimeout(restartTimeoutRef.current);
                restartTimeoutRef.current = null;
            }
            try {
                recognition.stop();
            } catch (e) {}
            setIsListening(false);
            setFeedback('Paused');
            speak('Voice assistant deactivated.');
        }
    }, [isOpen]);

    const processCommand = (cmd) => {
        const lowerCmd = cmd.toLowerCase().trim();
        console.log("Voice Command Recognized:", lowerCmd);
        setFeedback(`Heard: "${cmd}"`);

        // --- NAVIGATION COMMANDS ---
        if (lowerCmd.includes('go to dashboard') || lowerCmd.includes('open dashboard')) {
            speak('Navigating to Dashboard');
            onCommand('NAVIGATE', '/dashboard');
        }
        else if (lowerCmd.includes('go to detect') || lowerCmd.includes('open detection') || lowerCmd.includes('open detect') || lowerCmd.includes('new scan')) {
            speak('Opening Detection Center');
            onCommand('NAVIGATE', '/detect');
        }
        else if (lowerCmd.includes('go to advanced analysis') || lowerCmd.includes('open advanced analysis') || lowerCmd.includes('deep analysis') || lowerCmd.includes('advanced scan')) {
            speak('Opening Advanced Analysis');
            onCommand('NAVIGATE', '/advanced-analysis');
        }
        else if (lowerCmd.includes('go to settings') || lowerCmd.includes('open settings')) {
            speak('Opening Settings');
            onCommand('NAVIGATE', '/settings');
        }
        else if (lowerCmd.includes('go to about') || lowerCmd.includes('open about')) {
            speak('Opening About Us');
            onCommand('NAVIGATE', '/about');
        }
        else if (lowerCmd.includes('go to home') || lowerCmd.includes('open home')) {
            speak('Going Home');
            onCommand('NAVIGATE', '/home');
        }

        // --- MODALITY SELECTIONS (All 6 Supported Clinical Types) ---
        // 1. ECG
        else if (lowerCmd.includes('ecg') || lowerCmd.includes('e c g') || lowerCmd.includes('ekg') || lowerCmd.includes('cardiac') || lowerCmd.includes('heart rhythm') || lowerCmd.includes('electrocardiogram')) {
            speak('Selected ECG Analysis');
            onCommand('SET_REPORT_TYPE', 'ECG Analysis');
        }
        // 2. Lungs / Pneumonia
        else if (lowerCmd.includes('lung') || lowerCmd.includes('lungs') || lowerCmd.includes('pneumonia') || lowerCmd.includes('pulmo') || lowerCmd.includes('pulmonary') || lowerCmd.includes('chest scan')) {
            speak('Selected Lungs Scan');
            onCommand('SET_REPORT_TYPE', 'Lungs Scan');
        }
        // 3. Brain Tumor / MRI
        else if (lowerCmd.includes('brain') || lowerCmd.includes('tumor') || lowerCmd.includes('mri') || lowerCmd.includes('neuro') || lowerCmd.includes('neuroscan')) {
            speak('Selected MRI Brain Tumor Scan');
            onCommand('SET_REPORT_TYPE', 'MRI');
        }
        // 4. Retinopathy / Eye / Blindness
        else if (lowerCmd.includes('retina') || lowerCmd.includes('retinopathy') || lowerCmd.includes('blindness') || lowerCmd.includes('eye scan') || lowerCmd.includes('diabetic retinopathy')) {
            speak('Selected Retinal Scan');
            onCommand('SET_REPORT_TYPE', 'Blindness Severity Scale Detection');
        }
        // 5. Skin Lesion / Dermoscopy
        else if (lowerCmd.includes('skin') || lowerCmd.includes('lesion') || lowerCmd.includes('derm') || lowerCmd.includes('dermatology') || lowerCmd.includes('dermatoscopic') || lowerCmd.includes('melanoma')) {
            speak('Selected Dermatoscopic Analysis');
            onCommand('SET_REPORT_TYPE', 'Dermatoscopic Analysis');
        }
        // 6. Fracture / Bone X-Ray
        else if (lowerCmd.includes('x-ray') || lowerCmd.includes('x ray') || lowerCmd.includes('fracture') || lowerCmd.includes('bone') || lowerCmd.includes('skeletal')) {
            speak('Selected X-Ray Fracture Scan');
            onCommand('SET_REPORT_TYPE', 'X-Ray');
        }

        // --- WORKFLOW ACTIONS ---
        else if (lowerCmd.includes('upload') || lowerCmd.includes('select file') || lowerCmd.includes('choose file') || lowerCmd.includes('import scan') || lowerCmd.includes('add scan')) {
            speak('Opening file upload dialog');
            onCommand('TRIGGER_UPLOAD');
        }
        else if (lowerCmd.includes('launch deep analysis') || lowerCmd.includes('launch advanced analysis') || lowerCmd.includes('start deep analysis')) {
            speak('Launching deep analysis workstation');
            onCommand('LAUNCH_DEEP_ANALYSIS');
        }
        else if (lowerCmd.includes('analyze') || lowerCmd.includes('run analysis') || lowerCmd.includes('start analysis') || lowerCmd.includes('initiate analysis') || lowerCmd.includes('decode scan')) {
            speak('Initiating analysis');
            onCommand('RUN_ANALYSIS');
        }
        else if (lowerCmd.includes('reset') || lowerCmd.includes('clear form') || lowerCmd.includes('new case') || lowerCmd.includes('clear case')) {
            speak('Resetting case form');
            onCommand('RESET_CASE');
        }

        // --- CLINICAL CASE DATA & CONFIRMATION ---
        else if (lowerCmd.match(/^\d+$/) || lowerCmd.match(/^case \d+$/)) {
            const match = lowerCmd.match(/\d+/);
            if (match) {
                const value = match[0];
                speak(`Inputting case ${value}`);
                onCommand('INPUT_VALUE', value);
            }
        }
        else if (lowerCmd.includes('case number') || lowerCmd.match(/case\s+(\d+)/)) {
            const match = lowerCmd.match(/\d+/);
            if (match) {
                speak(`Setting case number ${match[0]}`);
                onCommand('SET_CASE_NUMBER', match[0]);
            } else {
                speak("Please say the case number.");
            }
        }
        else if (lowerCmd.includes('confirm') || lowerCmd.includes('next') || lowerCmd.includes('enter')) {
            speak('Confirmed');
            onCommand('CONFIRM');
        }
        else if (lowerCmd.includes('treatment plan') || lowerCmd.includes('generate plan')) {
            speak('Generating treatment plan');
            onCommand('GENERATE_TREATMENT_PLAN');
        }
        else if (lowerCmd.includes('agree') || lowerCmd.includes('accept')) {
            speak('Marked as agreed');
            onCommand('SET_AGREEMENT', 'Agree with AI assessment');
        }
        else if (lowerCmd.includes('disagree') || lowerCmd.includes('reject')) {
            speak('Marked as disagreed');
            onCommand('SET_AGREEMENT', 'Disagree with AI assessment');
        }
        else if (lowerCmd.includes('stop listening') || lowerCmd.includes('go to sleep') || lowerCmd.includes('close assistant')) {
            speak('Assistant going to sleep');
            setIsOpen(false);
        }
        else {
            setFeedback(`Unrecognized: "${cmd}"`);
        }
    };

    const toggleAssistant = () => {
        if (!isSupported) {
            setIsOpen(prev => !prev);
            setFeedback('Web Speech not supported in this browser. Please use Chrome or Edge.');
            return;
        }
        setIsOpen(prev => !prev);
    };

    return (
        <div className={`antigravity-wrapper ${isOpen ? 'open' : ''}`}>
            {isOpen && (
                <div className="assistant-panel glass-panel">
                    <div className="assistant-header">
                        <span className="status-dot" style={{ 
                            background: !isSupported ? '#ffaa00' : isListening ? '#00ff88' : '#ff4444' 
                        }}></span>
                        <span className="assistant-title">AI Voice Assistant</span>
                        <button className="close-btn" onClick={toggleAssistant} title="Close Assistant"><X size={14} /></button>
                    </div>
                    {!isSupported && (
                        <div style={{ color: '#ffaa00', fontSize: '0.8rem', marginBottom: '10px', display: 'flex', gap: '6px', alignItems: 'center' }}>
                            <AlertCircle size={14} /> Web Speech requires Chrome, Edge, or Brave (with shields configured).
                        </div>
                    )}
                    <div className="transcript-box">
                        {transcript || "Listening for commands..."}
                    </div>
                    <div className="feedback-line">
                        {feedback}
                    </div>
                    <div className="voice-waves">
                        {/* Visualizer bars */}
                        <div className={`bar ${isListening ? 'animate' : ''}`}></div>
                        <div className={`bar ${isListening ? 'animate' : ''}`}></div>
                        <div className={`bar ${isListening ? 'animate' : ''}`}></div>
                        <div className={`bar ${isListening ? 'animate' : ''}`}></div>
                    </div>
                </div>
            )}

            <button 
                className={`floating-mic-btn ${isListening ? 'listening' : ''}`} 
                onClick={toggleAssistant}
                title={isOpen ? "Deactivate Voice Assistant" : "Activate Voice Assistant"}
            >
                {isOpen ? <Mic size={24} /> : <MicOff size={24} />}
            </button>
        </div>
    );
};

export default AntiGravityAssistant;
